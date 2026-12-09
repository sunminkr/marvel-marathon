import { integer, sqliteTable, text, primaryKey, index } from 'drizzle-orm/sqlite-core';
export const watchProfiles = sqliteTable('watch_profiles', {
  userId: text('user_id').primaryKey(),
  state: text('state').notNull(),
  version: integer('version').notNull().default(0),
  updatedAt: text('updated_at').notNull(),
});
export const accountSettings = sqliteTable('account_settings', {
  userId: text('user_id').primaryKey(),
  nickname: text('nickname').notNull(),
  avatar: text('avatar').notNull().default('star'),
  color: text('color').notNull().default('#8eafff'),
  shareProgress: integer('share_progress').notNull().default(1),
  shareStatus: integer('share_status').notNull().default(1),
  defaults: text('defaults').notNull(),
  updatedAt: text('updated_at').notNull(),
});
export const watchGroups = sqliteTable('watch_groups', {
  id: text('id').primaryKey(),
  ownerId: text('owner_id').notNull(),
  name: text('name').notNull(),
  course: text('course').notNull(),
  courseVersion: integer('course_version').notNull().default(1),
  createdAt: text('created_at').notNull(),
});
export const groupMembers = sqliteTable(
  'group_members',
  {
    groupId: text('group_id').notNull(),
    userId: text('user_id').notNull(),
    role: text('role').notNull().default('member'),
    status: text('status').notNull().default('pending'),
    state: text('state').notNull(),
    version: integer('version').notNull().default(0),
    playing: integer('playing').notNull().default(0),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.groupId, t.userId] }), index('group_members_user').on(t.userId)],
);
export const groupInvites = sqliteTable(
  'group_invites',
  {
    tokenHash: text('token_hash').primaryKey(),
    groupId: text('group_id').notNull(),
    expiresAt: text('expires_at').notNull(),
    revokedAt: text('revoked_at'),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('group_invites_group').on(t.groupId)],
);
export const timelineComments = sqliteTable(
  'timeline_comments',
  {
    id: text('id').primaryKey(),
    scopeKey: text('scope_key').notNull(),
    groupId: text('group_id'),
    authorId: text('author_id').notNull(),
    workId: text('work_id').notNull(),
    unitId: text('unit_id').notNull(),
    seconds: integer('seconds').notNull(),
    body: text('body').notNull(),
    mood: text('mood').notNull().default('note'),
    spoiler: integer('spoiler').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (t) => [
    index('timeline_comments_scope').on(t.scopeKey),
    index('timeline_comments_author').on(t.authorId),
    index('timeline_comments_group').on(t.groupId),
  ],
);
