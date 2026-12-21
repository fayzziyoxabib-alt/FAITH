import { Controller, Delete, Get, HttpCode, Param, Patch, Post, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import {
  channelBody, channelUpdateBody, chatEditBody, chatMessageBody, knockDecisionBody, liveChatBody, meetingBody, meetingJoinBody,
  meetingModerationBody, reactionBody, stageBody, streamBody, voiceKickBody,
} from '@faith/validators';
import { z } from 'zod';
import { Auth, AuthContext, OptionalAuth, Public, RequirePermission, RequirePro } from '../auth/context';
import { AppOnly } from '../auth/app-only';
import { RateLimit } from '../core/rate-limit';
import { QText, ZBody } from '../core/zod';
import { ChatService } from './chat.service';
import { MeetingsService } from './meetings.service';
import { StreamsService } from './streams.service';

/** Community spaces: chat channels and voice rooms. */
@ApiTags('live')
@Controller()
export class SpacesController {
  constructor(private readonly chat: ChatService) {}

  @Get('spaces/:slug')
  space(@Auth() a: AuthContext, @Param('slug') slug: string) {
    return this.chat.space(slug, a.user.id);
  }

  @Post('communities/:id/channels')
  createChannel(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(channelBody) b: z.infer<typeof channelBody>) {
    return this.chat.createChannel(id, a.user.id, b);
  }

  @Patch('channels/:id')
  updateChannel(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(channelUpdateBody) b: z.infer<typeof channelUpdateBody>) {
    return this.chat.updateChannel(id, a.user.id, b);
  }

  @Delete('channels/:id')
  deleteChannel(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.chat.deleteChannel(id, a.user.id);
  }

  @Get('channels/:id/messages')
  history(@Auth() a: AuthContext, @Param('id') id: string, @QText('before', 64) before?: string) {
    return this.chat.history(id, a.user.id, before);
  }

  @Post('channels/:id/messages') @AppOnly() @RequirePro() @RateLimit(120, 60)
  send(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(chatMessageBody) b: z.infer<typeof chatMessageBody>) {
    return this.chat.send(id, a.user.id, b);
  }

  @Patch('channel-messages/:id')
  edit(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(chatEditBody) b: z.infer<typeof chatEditBody>) {
    return this.chat.edit(id, a.user.id, b.body);
  }

  @Delete('channel-messages/:id')
  remove(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.chat.remove(id, a.user.id);
  }

  @Put('channel-messages/:id/reactions') @RequirePro()
  react(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(reactionBody) b: z.infer<typeof reactionBody>) {
    return this.chat.react(id, a.user.id, b.emoji);
  }

  @Post('channels/:id/read') @HttpCode(200)
  read(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.chat.markRead(id, a.user.id);
  }

  @Post('channels/:id/voice') @AppOnly() @RequirePro() @HttpCode(200) @RateLimit(60, 60)
  voice(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.chat.voiceToken(id, a.user.id);
  }

  @Post('channels/:id/voice/kick') @HttpCode(200)
  kick(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(voiceKickBody) b: z.infer<typeof voiceKickBody>) {
    return this.chat.voiceKick(id, a.user.id, b.userId);
  }
}

/** Meetings behind a link, like Zoom and Google Meet. */
@ApiTags('live')
@Controller('meetings')
export class MeetingsController {
  constructor(private readonly meetings: MeetingsService) {}

  @Get()
  mine(@Auth() a: AuthContext) {
    return this.meetings.mine(a.user.id);
  }

  @Post() @AppOnly('meetings') @RequirePro() @RateLimit(30, 3600)
  create(@Auth() a: AuthContext, @ZBody(meetingBody) b: z.infer<typeof meetingBody>) {
    return this.meetings.create(a.user.id, b);
  }

  @Public() @Get(':code')
  info(@Param('code') code: string, @OptionalAuth() a?: AuthContext) {
    return this.meetings.info(code, a?.user.id);
  }

  @Public() @Post(':code/join') @AppOnly('meetings') @HttpCode(200) @RateLimit(30, 60)
  join(@Param('code') code: string, @OptionalAuth() a: AuthContext | undefined, @ZBody(meetingJoinBody) b: z.infer<typeof meetingJoinBody>) {
    return this.meetings.join(code, a?.user.id ?? null, b);
  }

  /** A guest in the waiting room asks whether they were let in. */
  @Public() @Get(':code/knocks/:id') @RateLimit(240, 60)
  knock(@Param('code') code: string, @Param('id') id: string, @QText('secret', 64) secret = '') {
    return this.meetings.knockStatus(code, id, secret);
  }

  @Get(':code/knocks')
  knocks(@Auth() a: AuthContext, @Param('code') code: string) {
    return this.meetings.knocks(code, a.user.id);
  }

  @Post(':code/knocks/:id') @HttpCode(200)
  decide(@Auth() a: AuthContext, @Param('code') code: string, @Param('id') id: string, @ZBody(knockDecisionBody) b: z.infer<typeof knockDecisionBody>) {
    return this.meetings.decide(code, id, a.user.id, b.admit);
  }

  @Delete(':code')
  remove(@Auth() a: AuthContext, @Param('code') code: string) {
    return this.meetings.remove(code, a.user.id);
  }

  @Post(':code/moderate') @HttpCode(200)
  moderate(@Auth() a: AuthContext, @Param('code') code: string, @ZBody(meetingModerationBody) b: z.infer<typeof meetingModerationBody>) {
    return this.meetings.moderate(code, a.user.id, b);
  }
}

/** Live broadcasts. */
@ApiTags('live')
@Controller()
export class StreamsController {
  constructor(private readonly streams: StreamsService) {}

  @Public() @Get('streams')
  discover() {
    return this.streams.discover();
  }

  @Get('my/streams')
  mine(@Auth() a: AuthContext) {
    return this.streams.mine(a.user.id);
  }

  @Post('streams') @AppOnly() @RequirePermission('community.manage') @RateLimit(30, 3600)
  create(@Auth() a: AuthContext, @ZBody(streamBody) b: z.infer<typeof streamBody>) {
    return this.streams.create(a.user.id, b);
  }

  @Public() @Get('streams/:id')
  detail(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.streams.detail(id, a?.user.id);
  }

  @Post('streams/:id/start') @AppOnly() @HttpCode(200)
  start(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.streams.start(id, a.user.id);
  }

  @Post('streams/:id/end') @HttpCode(200)
  end(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.streams.end(id, a.user.id);
  }

  @Post('streams/:id/host-token') @AppOnly() @HttpCode(200)
  hostToken(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.streams.hostToken(id, a.user.id);
  }

  @Public() @Post('streams/:id/viewer-token') @AppOnly() @HttpCode(200) @RateLimit(60, 60)
  viewerToken(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.streams.viewerToken(id, a?.user.id ?? null);
  }

  @Post('streams/:id/stage') @HttpCode(200)
  stage(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(stageBody) b: z.infer<typeof stageBody>) {
    return this.streams.setStage(id, a.user.id, b.userId, b.on);
  }

  @Post('streams/:id/ingest') @AppOnly() @HttpCode(200) @RateLimit(10, 3600)
  ingest(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.streams.ingest(id, a.user.id);
  }

  @Public() @Get('streams/:id/chat')
  chat(@Param('id') id: string, @OptionalAuth() a?: AuthContext) {
    return this.streams.chat(id, a?.user.id ?? null);
  }

  @Post('streams/:id/chat') @AppOnly() @RequirePro() @RateLimit(120, 60)
  say(@Auth() a: AuthContext, @Param('id') id: string, @ZBody(liveChatBody) b: z.infer<typeof liveChatBody>) {
    return this.streams.say(id, a.user.id, b.body);
  }

  @Delete('stream-chat/:id')
  unsay(@Auth() a: AuthContext, @Param('id') id: string) {
    return this.streams.unsay(id, a.user.id);
  }
}

