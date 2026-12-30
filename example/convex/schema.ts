import { defineSchema, defineTable } from 'convex/server';
import { v } from 'convex/values';

export const taskStatus = v.union(v.literal('todo'), v.literal('doing'), v.literal('done'));

export default defineSchema({
  users: defineTable({
    name: v.string(),
    email: v.string(),
    color: v.string(),
  }).index('by_email', ['email']),

  projects: defineTable({
    name: v.string(),
    description: v.string(),
    ownerId: v.id('users'),
  }).index('by_owner', ['ownerId']),

  members: defineTable({
    projectId: v.id('projects'),
    userId: v.id('users'),
    role: v.union(v.literal('owner'), v.literal('editor'), v.literal('viewer')),
  })
    .index('by_project', ['projectId'])
    .index('by_user', ['userId'])
    .index('by_project_and_user', ['projectId', 'userId']),

  tasks: defineTable({
    projectId: v.id('projects'),
    title: v.string(),
    status: taskStatus,
    assigneeId: v.optional(v.id('users')),
    createdBy: v.id('users'),
    commentCount: v.number(),
  })
    .index('by_project_and_status', ['projectId', 'status'])
    .searchIndex('search_title', { searchField: 'title', filterFields: ['projectId'] }),

  comments: defineTable({
    taskId: v.id('tasks'),
    authorId: v.id('users'),
    body: v.string(),
  }).index('by_task', ['taskId']),

  activity: defineTable({
    projectId: v.id('projects'),
    actorId: v.id('users'),
    message: v.string(),
  }).index('by_project', ['projectId']),
});
