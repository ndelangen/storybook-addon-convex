// The example's story data: a small team with two projects. Stories start from this and change
// what they need, so every story reads like a real account.
import { ref, seed } from 'storybook-addon-convex';
import type { SeedTables } from 'storybook-addon-convex';

import type { DataModel } from '../convex/_generated/dataModel';

export type Tables = SeedTables<DataModel>;

const users: Tables['users'] = [
  { $key: 'ada', name: 'Ada Lovelace', email: 'ada@example.com', color: '#8250df' },
  { $key: 'grace', name: 'Grace Hopper', email: 'grace@example.com', color: '#1a7f37' },
  { $key: 'linus', name: 'Linus Pauling', email: 'linus@example.com', color: '#bc4c00' },
  { $key: 'margaret', name: 'Margaret Hamilton', email: 'margaret@example.com', color: '#0969da' },
];

const projects: Tables['projects'] = [
  { $key: 'apollo', name: 'Apollo launch', description: 'Everything left before the launch window opens.', ownerId: ref('ada') },
  { $key: 'website', name: 'Website refresh', description: 'New landing page and docs.', ownerId: ref('grace') },
];

const members: Tables['members'] = [
  { projectId: ref('apollo'), userId: ref('ada'), role: 'owner' },
  { projectId: ref('apollo'), userId: ref('grace'), role: 'editor' },
  { projectId: ref('apollo'), userId: ref('linus'), role: 'viewer' },
  { projectId: ref('website'), userId: ref('grace'), role: 'owner' },
  { projectId: ref('website'), userId: ref('ada'), role: 'editor' },
];

const apolloTodo = [
  'Write the launch checklist',
  'Book the press room',
  'Check the fuel loading procedure',
  'Rehearse the abort sequence',
  'Print the mission patches',
  'Confirm the weather window',
  'Brief the recovery team',
];

const tasks: Tables['tasks'] = [
  ...apolloTodo.map((title, index) => ({
    $key: `apollo-todo-${index}`,
    projectId: ref('apollo'),
    title,
    status: 'todo' as const,
    createdBy: ref('ada'),
    assigneeId: index % 2 === 0 ? ref('grace') : undefined,
    commentCount: 0,
  })),
  { $key: 'guidance', projectId: ref('apollo'), title: 'Test the guidance computer', status: 'doing', createdBy: ref('ada'), assigneeId: ref('ada'), commentCount: 0 },
  { projectId: ref('apollo'), title: 'Update the launch timeline', status: 'doing', createdBy: ref('grace'), assigneeId: ref('grace'), commentCount: 0 },
  { projectId: ref('apollo'), title: 'Order spare O-rings', status: 'done', createdBy: ref('ada'), commentCount: 0 },
  { projectId: ref('apollo'), title: 'Sign the range safety plan', status: 'done', createdBy: ref('ada'), assigneeId: ref('ada'), commentCount: 0 },
  { projectId: ref('website'), title: 'Draft the launch blog post', status: 'todo', createdBy: ref('grace'), commentCount: 0 },
];

// Seeds run through the app's triggers, so the guidance task's `commentCount` becomes 2 from these.
const comments: Tables['comments'] = [
  { taskId: ref('guidance'), authorId: ref('grace'), body: 'The rope memory arrived this morning.' },
  { taskId: ref('guidance'), authorId: ref('ada'), body: 'Great, I will run the full test on Friday.' },
];

const activity: Tables['activity'] = [
  { projectId: ref('apollo'), actorId: ref('grace'), message: 'moved “Order spare O-rings” to done' },
  { projectId: ref('apollo'), actorId: ref('ada'), message: 'added “Brief the recovery team”' },
];

export const team: Tables = { users, projects, members, tasks, comments, activity };

/** The team's data, with any tables replaced. */
export function teamDatabase(changes: Tables = {}) {
  return seed<DataModel>({ ...team, ...changes });
}
