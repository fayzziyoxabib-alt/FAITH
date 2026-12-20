import { describe, expect, it } from 'vitest';
import { parseStudents } from './students';

describe('parseStudents', () => {
  it('reads a Moodle user export by its column names', () => {
    const csv = '\uFEFFusername,idnumber,firstname,lastname,email,department,cohort1\ndilnoza,S-001,Dilnoza,Rahimova,d@uni.uz,"Computer Science, AI",CS-21\njasur,,Jasur,Aliyev,not-an-email,,\n';
    expect(parseStudents(csv)).toEqual([
      { name: 'Dilnoza Rahimova', studentNumber: 'S-001', group: 'CS-21', department: 'Computer Science, AI', email: 'd@uni.uz' },
      { name: 'Jasur Aliyev', studentNumber: undefined, group: undefined, department: undefined, email: undefined },
    ]);
  });
  it('still reads a simple pasted list', () => {
    expect(parseStudents('Dilnoza Rahimova; S-001; CS-21; CS\nJasur Aliyev; S-002; CS-21; ; jasur@mail.uz\n\nX')).toEqual([
      { name: 'Dilnoza Rahimova', studentNumber: 'S-001', group: 'CS-21', department: 'CS', email: undefined },
      { name: 'Jasur Aliyev', studentNumber: 'S-002', group: 'CS-21', department: undefined, email: 'jasur@mail.uz' },
    ]);
    expect(parseStudents('  ')).toEqual([]);
  });
});
