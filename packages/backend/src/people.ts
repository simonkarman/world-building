import {
  AdminAddUserToGroupCommand, AdminCreateUserCommand, AdminDeleteUserCommand, AdminRemoveUserFromGroupCommand, AdminUserGlobalSignOutCommand,
  CognitoIdentityProviderClient, ListUsersCommand, ListUsersInGroupCommand, UnsupportedUserStateException, UserNotFoundException,
  UsernameExistsException, type UserType,
} from '@aws-sdk/client-cognito-identity-provider';
import { UserError, type Person } from '@world-building/core';

export const ADMINS = 'admins';
export type Login = Omit<Person, 'worlds'>;

/** Who can sign in, and who is an admin. Which worlds someone can use is in the table (see access.ts). */
export interface People {
  list(): Promise<Login[]>;
  /** Cognito sends the invite email with a temporary password. */
  invite(email: string): Promise<void>;
  resend(email: string): Promise<void>;
  setAdmin(email: string, admin: boolean): Promise<void>;
  remove(email: string): Promise<void>;
}

const emailOf = (u: UserType) => (u.Attributes?.find((a) => a.Name === 'email')?.Value ?? u.Username ?? '').toLowerCase();

export class CognitoPeople implements People {
  constructor(private readonly UserPoolId: string, private readonly client = new CognitoIdentityProviderClient({})) {}
  static fromEnv() {
    const id = process.env.USER_POOL_ID;
    if (!id) throw new Error('USER_POOL_ID is not set');
    return new CognitoPeople(id);
  }
  async list() {
    const { UserPoolId } = this;
    const all = async (page: (token?: string) => Promise<{ Users?: UserType[]; next?: string }>) => {
      const out: UserType[] = [];
      let token: string | undefined;
      do { const r = await page(token); out.push(...(r.Users ?? [])); token = r.next; } while (token);
      return out;
    };
    const [users, admins] = await Promise.all([
      all(async (t) => { const r = await this.client.send(new ListUsersCommand({ UserPoolId, PaginationToken: t })); return { Users: r.Users, next: r.PaginationToken }; }),
      all(async (t) => { const r = await this.client.send(new ListUsersInGroupCommand({ UserPoolId, GroupName: ADMINS, NextToken: t })); return { Users: r.Users, next: r.NextToken }; }),
    ]);
    const isAdmin = new Set(admins.map(emailOf));
    return users.map((u): Login => ({
      email: emailOf(u), admin: isAdmin.has(emailOf(u)),
      status: u.UserStatus === 'CONFIRMED' ? 'active' : u.UserStatus === 'FORCE_CHANGE_PASSWORD' ? 'invited' : 'other',
    })).sort((a, b) => a.email.localeCompare(b.email));
  }
  async invite(email: string) {
    try {
      await this.client.send(new AdminCreateUserCommand({
        UserPoolId: this.UserPoolId, Username: email, DesiredDeliveryMediums: ['EMAIL'],
        UserAttributes: [{ Name: 'email', Value: email }, { Name: 'email_verified', Value: 'true' }],
      }));
    } catch (e) {
      if (e instanceof UsernameExistsException) throw new UserError(`${email} can already sign in.`);
      throw e;
    }
  }
  async resend(email: string) {
    try {
      await this.client.send(new AdminCreateUserCommand({ UserPoolId: this.UserPoolId, Username: email, MessageAction: 'RESEND', DesiredDeliveryMediums: ['EMAIL'] }));
    } catch (e) {
      if (e instanceof UserNotFoundException) throw new UserError(`${email} is not invited.`);
      if (e instanceof UnsupportedUserStateException) throw new UserError(`${email} has already signed in.`);
      throw e;
    }
  }
  async setAdmin(email: string, admin: boolean) {
    const who = { UserPoolId: this.UserPoolId, Username: email };
    await this.client.send(admin ? new AdminAddUserToGroupCommand({ ...who, GroupName: ADMINS }) : new AdminRemoveUserFromGroupCommand({ ...who, GroupName: ADMINS }));
    if (!admin) await this.client.send(new AdminUserGlobalSignOutCommand(who));
  }
  async remove(email: string) {
    try { await this.client.send(new AdminDeleteUserCommand({ UserPoolId: this.UserPoolId, Username: email })); }
    catch (e) { if (!(e instanceof UserNotFoundException)) throw e; }
  }
}

/** People in memory, for tests and local runs. */
export class MemoryPeople implements People {
  constructor(readonly people: Login[] = [{ email: 'admin@example.com', status: 'active', admin: true }]) {}
  async list() { return structuredClone(this.people); }
  async invite(email: string) {
    if (this.people.some((p) => p.email === email)) throw new UserError(`${email} can already sign in.`);
    this.people.push({ email, status: 'invited', admin: false });
  }
  async resend(email: string) { if (!this.people.some((p) => p.email === email && p.status === 'invited')) throw new UserError(`${email} is not waiting for an invite.`); }
  async setAdmin(email: string, admin: boolean) { const p = this.people.find((x) => x.email === email); if (p) p.admin = admin; }
  async remove(email: string) { const i = this.people.findIndex((p) => p.email === email); if (i >= 0) this.people.splice(i, 1); }
}
