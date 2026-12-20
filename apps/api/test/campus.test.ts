import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { fixtures, TestApp } from './harness';

/**
 * A university from registration to a working campus: documents, review, student logins, a join
 * code, an event with an application form, a members-free course with a test, a members-only
 * video, and the support chat from a visitor to an agent.
 */
describe('campus', () => {
  const t = new TestApp();
  beforeAll(async () => { await t.start(); });
  afterAll(async () => { await t.stop(); });

  it('registers a university, verifies it with documents, and runs it as a campus', async () => {
    const rector = await t.signUp(['discover'], { displayName: 'Aziz Karimov' });
    const reviewer = await t.signUp([], { displayName: 'Reviewer' });
    await t.makeStaff(reviewer.id, 'moderator');

    // Registration with brand details.
    const org = (await rector.agent.post('/v1/orgs').send({
      name: t.unique('Tashkent Tech University'), type: 'UNIVERSITY', details: { leaderName: 'Aziz Karimov', studentCount: '1200' }, legalName: 'TTU LLC', tin: '301234567', licenseNumber: 'L-12345',
      about: 'A technical university.', city: 'Tashkent', address: 'Amir Temur 1', phone: '+998 71 200 00 00', email: 'info@ttu.uz',
    }).expect(201)).body as { id: string; slug: string; status: string };
    expect(org.status).toBe('DRAFT');

    // Publishing before verification is refused; a draft is fine.
    await rector.agent.post(`/v1/orgs/${org.id}/posts`).send({ kind: 'NEWS', title: 'Hello', body: 'First news' }).expect(409);

    // Documents: a public image upload is refused, a private one is accepted.
    const publicImg = (await rector.agent.post('/v1/uploads?purpose=image').attach('file', fixtures.png, 'licence.png').expect(201)).body;
    await rector.agent.post('/v1/verifications').send({ kind: 'ORGANIZATION', orgId: org.id, documents: [{ kind: 'license', uploadId: publicImg.id }] }).expect(400);
    await rector.agent.post('/v1/verifications').send({ kind: 'ORGANIZATION', orgId: org.id, documents: [] }).expect(400);
    const licence = (await rector.agent.post('/v1/uploads?purpose=verification').attach('file', fixtures.png, 'licence.png').expect(201)).body;
    expect(licence.storageKey.startsWith('private/')).toBe(true);
    const sent = (await rector.agent.post('/v1/verifications').send({
      kind: 'ORGANIZATION', orgId: org.id, details: { legalName: 'TTU LLC', tin: '301234567', licenseNumber: 'L-12345' },
      documents: [{ kind: 'license', uploadId: licence.id }],
    }).expect(201)).body as { id: string; status: string };
    expect(sent.status).toBe('PENDING');
    await rector.agent.post('/v1/verifications').send({ kind: 'ORGANIZATION', orgId: org.id, documents: [{ kind: 'license', uploadId: licence.id }] }).expect(409);

    // Someone else cannot open the document; the reviewer can, and sees the checks.
    const other = await t.signUp();
    const mine = (await rector.agent.get('/v1/verifications').expect(200)).body as { documents: { id: string }[] }[];
    const docId = mine[0]!.documents[0]!.id;
    await other.agent.get(`/v1/verifications/documents/${docId}/file`).expect(404);
    await rector.agent.get(`/v1/verifications/documents/${docId}/file`).expect(200);
    await other.agent.get('/v1/admin/verifications').expect(403);
    const queue = (await reviewer.agent.get('/v1/admin/verifications').expect(200)).body as { id: string; checks: { key: string; result: string }[] }[];
    const item = queue.find((q) => q.id === sent.id)!;
    expect(item.checks.find((c) => c.key === 'documents')?.result).toBe('pass');
    expect(item.checks.find((c) => c.key === 'tin')?.result).toBe('pass');
    await reviewer.agent.get(`/v1/verifications/documents/${docId}/file`).expect(200);
    expect(await t.db.auditLog.count({ where: { action: 'verification.document_viewed', actorId: reviewer.id } })).toBe(1);

    // A rejection needs a reason; approval makes it a campus.
    await reviewer.agent.post(`/v1/admin/verifications/${sent.id}/decide`).send({ approve: false }).expect(400);
    await reviewer.agent.post(`/v1/admin/verifications/${sent.id}/decide`).send({ approve: true }).expect(200);
    await reviewer.agent.post(`/v1/admin/verifications/${sent.id}/decide`).send({ approve: true }).expect(404);
    const me = (await rector.agent.get('/v1/me').expect(200)).body as { roles: string[]; workspaces: string[] };
    expect(me.roles).toContain('university');
    expect(me.workspaces).toContain('campus');
    const [managed] = (await rector.agent.get('/v1/orgs/mine').expect(200)).body as { id: string; status: string; joinCode: string }[];
    expect(managed!.status).toBe('VERIFIED');
    expect(managed!.joinCode).toMatch(/^[A-Z2-9]{8}$/);

    // Names that were proven are locked now.
    await rector.agent.patch(`/v1/orgs/${org.id}`).send({ legalName: 'Other LLC' }).expect(409);
    await rector.agent.patch(`/v1/orgs/${org.id}`).send({ tagline: 'Engineering the future' }).expect(200);

    // Student logins: the passwords appear once; the student must change it at first sign-in.
    const made = (await rector.agent.post(`/v1/orgs/${org.id}/students`).send({ students: [{ name: 'Dilnoza Rahimova', studentNumber: 'S-001', group: 'CS-21' }] }).expect(200)).body as { students: { username: string; password: string }[] };
    const login = made.students[0]!;
    expect(login.password).toMatch(/^[A-Za-z2-9]{4}-[A-Za-z2-9]{4}-[A-Za-z2-9]{4}$/);
    const student = request.agent(t.app.getHttpServer());
    await student.post('/v1/auth/login').send({ email: login.username, password: login.password }).expect(200);
    const sMe = (await student.get('/v1/me').expect(200)).body as { roles: string[]; mustChangePassword: boolean };
    expect(sMe.mustChangePassword).toBe(true);
    expect(sMe.roles).toContain('student');
    await student.post('/v1/auth/change-password').send({ current: login.password, next: 'a-new-long-password-2026' }).expect(200);
    expect(((await student.get('/v1/me').expect(200)).body as { mustChangePassword: boolean }).mustChangePassword).toBe(false);

    // A person with their own account joins with the code.
    const joiner = await t.signUp([], { displayName: 'Jasur' });
    await joiner.agent.post('/v1/orgs/join').send({ code: 'WRONGCODE' }).expect(404);
    await joiner.agent.post('/v1/orgs/join').send({ code: managed!.joinCode }).expect(200);
    expect(((await joiner.agent.get('/v1/me').expect(200)).body as { roles: string[] }).roles).toContain('student');

    // An event with an application form and one place.
    const event = (await rector.agent.post(`/v1/orgs/${org.id}/posts`).send({
      kind: 'EVENT', title: t.unique('Hackathon'), body: 'Build something in 24 hours.', acceptEntries: true, capacity: 1,
      formFields: [{ key: 'team', label: 'Team name', type: 'text', required: true }, { key: 'track', label: 'Track', type: 'select', options: ['AI', 'Web'], required: true }],
    }).expect(201)).body as { id: string; slug: string };
    expect(((await t.http.get(`/v1/news/${event.slug}`).expect(200)).body as { open: boolean }).open).toBe(true);
    await joiner.agent.post(`/v1/news/${event.slug}/entries`).send({ answers: { team: 'Ants' } }).expect(400);
    await joiner.agent.post(`/v1/news/${event.slug}/entries`).send({ answers: { team: 'Ants', track: 'Mobile' } }).expect(400);
    const first = (await joiner.agent.post(`/v1/news/${event.slug}/entries`).send({ answers: { team: 'Ants', track: 'AI' } }).expect(200)).body as { status: string };
    expect(first.status).toBe('SUBMITTED');
    const second = (await student.post(`/v1/news/${event.slug}/entries`).send({ answers: { team: 'Bees', track: 'Web' } }).expect(200)).body as { status: string };
    expect(second.status).toBe('WAITLISTED');
    const entries = (await rector.agent.get(`/v1/org-posts/${event.id}/entries`).expect(200)).body as { entries: { id: string; person: { member: { studentNumber: string | null } | null } }[] };
    expect(entries.entries).toHaveLength(2);
    await joiner.agent.get(`/v1/org-posts/${event.id}/entries`).expect(403);
    const csv = await rector.agent.get(`/v1/org-posts/${event.id}/entries.csv`).expect(200);
    expect(csv.text).toContain('Ants');
    await rector.agent.patch(`/v1/org-entries/${entries.entries[0]!.id}`).send({ status: 'ACCEPTED' }).expect(200);

    // A course of the university, free for its members, with a test after the lesson.
    const course = (await rector.agent.post('/v1/creator/courses').send({ title: t.unique('Algorithms'), summary: 'Sorting and searching' }).expect(201)).body as { id: string; slug: string };
    const section = (await rector.agent.post(`/v1/creator/courses/${course.id}/sections`).send({ title: 'Week 1' }).expect(201)).body as { id: string };
    const lesson = (await rector.agent.post(`/v1/creator/sections/${section.id}/lessons`).send({ title: 'Big O', body: 'Growth of functions' }).expect(201)).body as { id: string };
    await rector.agent.post(`/v1/creator/courses/${course.id}/published`).send({ published: true }).expect(200);
    await rector.agent.put(`/v1/creator/courses/${course.id}/org`).send({ orgId: org.id, membersFree: true }).expect(200);
    await rector.agent.put(`/v1/lessons/${lesson.id}/quiz`).send({
      passPct: 50,
      questions: [
        { prompt: 'Binary search is', options: ['O(n)', 'O(log n)'], correct: [1] },
        { prompt: 'Pick the stable sorts', options: ['Merge sort', 'Quick sort', 'Insertion sort'], correct: [0, 2] },
      ],
    }).expect(200);
    const outsider = await t.signUp();
    await outsider.agent.get(`/v1/lessons/${lesson.id}/quiz`).expect(403);
    const quiz = (await joiner.agent.get(`/v1/lessons/${lesson.id}/quiz`).expect(200)).body as { questions: { id: string; correct?: number[] }[] };
    expect(quiz.questions[0]!.correct).toBeUndefined();
    const [q1, q2] = quiz.questions;
    const failed = (await joiner.agent.post(`/v1/lessons/${lesson.id}/quiz/attempts`).send({ answers: { [q1!.id]: [0], [q2!.id]: [0] } }).expect(200)).body as { passed: boolean; results: { correct?: number[] }[] };
    expect(failed.passed).toBe(false);
    expect(failed.results[0]!.correct).toBeUndefined();
    const passed = (await joiner.agent.post(`/v1/lessons/${lesson.id}/quiz/attempts`).send({ answers: { [q1!.id]: [1], [q2!.id]: [2, 0] } }).expect(200)).body as { passed: boolean; score: number; progress: { courseCompleted: boolean } };
    expect(passed.passed).toBe(true);
    expect(passed.score).toBe(2);
    expect(passed.progress.courseCompleted).toBe(true);
    await joiner.agent.post(`/v1/lessons/${lesson.id}/beat`).send({ seconds: 30, positionSec: 30, durationSec: 600 }).expect(200);
    await joiner.agent.post(`/v1/lessons/${lesson.id}/beat`).send({ seconds: 120, positionSec: 150 }).expect(200);
    const stats = (await rector.agent.get(`/v1/creator/courses/${course.id}/analytics`).expect(200)).body as {
      totals: { completed: number; viewers: number; watchedSeconds: number }; lessons: { quiz: { passed: number; attempts: number } }[];
    };
    expect(stats.totals.completed).toBe(1);
    expect(stats.totals.viewers).toBe(1);
    // The second beat came seconds after the first: it cannot add two minutes.
    expect(stats.totals.watchedSeconds).toBeLessThan(60);
    expect(stats.lessons[0]!.quiz).toMatchObject({ passed: 1, attempts: 2 });
    await joiner.agent.get(`/v1/creator/courses/${course.id}/analytics`).expect(404);

    // A members-only video of the university.
    const upload = (await rector.agent.post('/v1/uploads?purpose=video').attach('file', fixtures.mp4, 'lecture.mp4').expect(201)).body as { id: string };
    const video = (await rector.agent.post('/v1/videos').send({ uploadId: upload.id, title: 'Opening lecture', visibility: 'MEMBERS', orgId: org.id }).expect(201)).body as { id: string };
    await outsider.agent.get(`/v1/videos/${video.id}`).expect(403);
    await joiner.agent.get(`/v1/videos/${video.id}`).expect(200);
    await joiner.agent.get(`/v1/videos/${video.id}/stream`).expect(403);
    await joiner.agent.get(`/v1/videos/${video.id}/stream`).set('Sec-Fetch-Dest', 'video').set('Sec-Fetch-Site', 'same-origin').expect(206);
    const feed = (await t.http.get('/v1/videos').expect(200)).body as { items: { id: string }[] };
    expect(feed.items.some((v) => v.id === video.id)).toBe(false);

    // The public page shows the verified university with its course and event.
    const page = (await t.http.get(`/v1/directory/${org.slug}`).expect(200)).body as { courses: unknown[]; posts: unknown[]; counts: { students: number } };
    expect(page.courses).toHaveLength(1);
    expect(page.counts.students).toBe(2);
    const home = (await joiner.agent.get('/v1/campus/home').expect(200)).body as { campuses: { courses: { completed: boolean }[] }[] };
    expect(home.campuses[0]!.courses[0]!.completed).toBe(true);
  });

  it('answers a visitor in the support chat and hands them to a person', async () => {
    const secret = 'guest-secret-0123456789abcdefghij';
    const visitor = request.agent(t.app.getHttpServer());
    await visitor.post('/v1/support/chats').send({ message: 'hello' }).expect(400);
    const chat = (await visitor.post('/v1/support/chats').set('x-support-secret', secret).send({ message: "Kursga qanday to'lov qilaman?", locale: 'uz' }).expect(200)).body as { id: string };
    // The assistant greets, then answers (from its help topics when Claude is not configured).
    let view = { messages: [] as { author: string; body: string }[], status: '' };
    const answered = () => view.messages.filter((m) => m.author === 'BOT').length >= 2;
    for (let i = 0; i < 200 && !answered(); i++) {
      await new Promise((r) => setTimeout(r, 50));
      view = (await visitor.get(`/v1/support/chats/${chat.id}`).set('x-support-secret', secret).expect(200)).body;
    }
    expect(answered()).toBe(true);
    await t.http.get(`/v1/support/chats/${chat.id}`).set('x-support-secret', 'another-secret-0123456789abcdefgh').expect(404);

    await visitor.post(`/v1/support/chats/${chat.id}/handoff`).set('x-support-secret', secret).send({}).expect(200);
    const agent = await t.signUp([], { displayName: 'Malika' });
    await t.makeStaff(agent.id, 'support');
    const queue = (await agent.agent.get('/v1/admin/support/chats').expect(200)).body as { id: string; status: string }[];
    expect(queue.find((c) => c.id === chat.id)?.status).toBe('WAITING');
    await agent.agent.post(`/v1/admin/support/chats/${chat.id}/messages`).send({ body: 'Salom, men Malika. Yordam beraman.' }).expect(200);
    view = (await visitor.get(`/v1/support/chats/${chat.id}`).set('x-support-secret', secret).expect(200)).body;
    expect(view.status).toBe('ACTIVE');
    expect(view.messages.some((m) => m.author === 'AGENT')).toBe(true);
    await agent.agent.get('/v1/admin/support/agents').expect(403);
    await agent.agent.post(`/v1/admin/support/chats/${chat.id}/close`).expect(200);
    await visitor.post(`/v1/support/chats/${chat.id}/rating`).set('x-support-secret', secret).send({ rating: 5 }).expect(200);
    expect((await t.db.supportChat.findUniqueOrThrow({ where: { id: chat.id } })).rating).toBe(5);
  });

  it('reaches a person from the first moment: by the button before any question, or by asking in words', async () => {
    type View = { id: string; status: string; messages: { author: string; body: string }[] };
    const agent = await t.signUp([], { displayName: 'Dilnoza' });
    await t.makeStaff(agent.id, 'support');
    const told = (chatId: string) => t.db.notification.count({ where: { userId: agent.id, kind: 'support.waiting', href: `/admin/support/chats?chat=${chatId}` } });

    // The button before any question: the chat starts empty, its greeting names the button, then it queues.
    const first = 'guest-secret-button-0123456789abcd';
    const visitor = request.agent(t.app.getHttpServer());
    const started = (await visitor.post('/v1/support/chats').set('x-support-secret', first).send({ locale: 'ru' }).expect(200)).body as View;
    expect(started.status).toBe('BOT');
    expect(started.messages[0]!.body).toContain('«Связаться с оператором»');
    const queued = (await visitor.post(`/v1/support/chats/${started.id}/handoff`).set('x-support-secret', first).send({}).expect(200)).body as View;
    expect(queued.status).toBe('WAITING');
    expect(queued.messages.at(-1)?.author).toBe('SYSTEM');
    // Pressing it again changes nothing and tells the team once.
    await visitor.post(`/v1/support/chats/${started.id}/handoff`).set('x-support-secret', first).send({}).expect(200);
    expect(await t.db.supportChatMessage.count({ where: { chatId: started.id, author: 'SYSTEM' } })).toBe(1);
    expect(await told(started.id)).toBe(1);

    // In words: "operator kerak" queues the chat at once, with no "I could not find an answer" first.
    const second = 'guest-secret-words-0123456789abcdef';
    const asked = (await request(t.app.getHttpServer()).post('/v1/support/chats').set('x-support-secret', second).send({ message: 'Salom, operator kerak', locale: 'uz' }).expect(200)).body as View;
    expect(asked.status).toBe('WAITING');
    expect(asked.messages.map((m) => m.author)).toEqual(['BOT', 'USER', 'SYSTEM']);
    expect(asked.messages[0]!.body).toContain('«Operator bilan gaplashish»');
    expect(await told(asked.id)).toBe(1);
    const queue = (await agent.agent.get('/v1/admin/support/chats').expect(200)).body as { id: string; status: string }[];
    expect(queue.filter((c) => [started.id, asked.id].includes(c.id)).map((c) => c.status)).toEqual(['WAITING', 'WAITING']);

    // A signed-in member asking in Russian, mid-conversation, is queued the same way.
    const member = await t.signUp([], { displayName: 'Oleg' });
    const chat = (await member.agent.post('/v1/support/chats').send({ locale: 'ru' }).expect(200)).body as View;
    await member.agent.post(`/v1/support/chats/${chat.id}/messages`).send({ body: 'Позовите, пожалуйста, оператора' }).expect(200);
    expect((await member.agent.get(`/v1/support/chats/${chat.id}`).expect(200)).body.status).toBe('WAITING');

    // A question that only mentions staff stays with the assistant, which answers it.
    const third = 'guest-secret-staff-0123456789abcdef';
    const plain = (await request(t.app.getHttpServer()).post('/v1/support/chats').set('x-support-secret', third).send({ message: 'Xodimlar chekni qachon tasdiqlaydi?', locale: 'uz' }).expect(200)).body as View;
    expect(plain.status).toBe('BOT');
    let view = plain;
    for (let i = 0; i < 200 && view.messages.filter((m) => m.author === 'BOT').length < 2; i++) {
      await new Promise((r) => setTimeout(r, 50));
      view = (await request(t.app.getHttpServer()).get(`/v1/support/chats/${plain.id}`).set('x-support-secret', third).expect(200)).body as View;
    }
    expect(view.messages.filter((m) => m.author === 'BOT').length).toBe(2);
    expect(view.status).toBe('BOT');
  });
});
