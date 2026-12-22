import { Controller, Get, HttpCode, Patch, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Persona, PERSONAS } from '@faith/config';
import {
  addRoleBody, onboardingBody, organizationBody, preferencesBody, profileBody,
} from '@faith/validators';
import type { z } from 'zod';
import { Auth, AuthContext } from '../auth/context';
import { RateLimit } from '../core/rate-limit';
import { QText, ZBody } from '../core/zod';
import { IdentityService } from './identity.service';

@ApiTags('identity')
@Controller()
export class IdentityController {
  constructor(private readonly identity: IdentityService) {}

  @Get('me')
  me(@Auth() a: AuthContext) {
    return this.identity.me(a);
  }

  @Patch('me/profile')
  profile(@Auth() a: AuthContext, @ZBody(profileBody) b: z.infer<typeof profileBody>) {
    return this.identity.updateProfile(a.user.id, b);
  }

  @Patch('me/preferences')
  preferences(@Auth() a: AuthContext, @ZBody(preferencesBody) b: z.infer<typeof preferencesBody>) {
    return this.identity.updatePreferences(a, b);
  }

  @Post('me/roles') @HttpCode(200)
  addRole(@Auth() a: AuthContext, @ZBody(addRoleBody) b: z.infer<typeof addRoleBody>) {
    return this.identity.addPersona(a, b.persona);
  }

  @Get('onboarding/questions')
  questions(@QText('personas', 300) personas = '') {
    const list = personas.split(',').filter((p): p is Persona => (PERSONAS as readonly string[]).includes(p));
    return this.identity.onboardingQuestions(list);
  }

  @Post('onboarding') @HttpCode(200)
  onboard(@Auth() a: AuthContext, @ZBody(onboardingBody) b: z.infer<typeof onboardingBody>) {
    return this.identity.completeOnboarding(a, b);
  }

  @Get('organizations')
  orgs(@Auth() a: AuthContext) {
    return this.identity.myOrganizations(a.user.id);
  }

  // Still used by the brand workspace; limited like POST /orgs.
  @Post('organizations') @RateLimit(10, 3600)
  createOrg(@Auth() a: AuthContext, @ZBody(organizationBody) b: z.infer<typeof organizationBody>) {
    return this.identity.createOrganization(a.user.id, b);
  }
}
