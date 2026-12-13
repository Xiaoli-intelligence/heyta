import type { MaterializedState } from '@heyta/op-log';
import type { AiToolProposal } from './ai-tool-run.js';

/** Display data only. Submission always uses the original, validated proposal. */
export function assistantChange(proposal: AiToolProposal, state: MaterializedState) {
  const intent = proposal.intent;
  const task = (id: string) => state.tasks[id]?.title;
  switch (intent.action) {
    case 'trash-task': return { action: 'trash-task', subjects: [task(intent.taskId)] } as const;
    case 'trash-tasks': return { action: 'trash-task', subjects: intent.taskIds.map(task) } as const;
    case 'abandon-task': return { action: intent.action, subjects: [task(intent.taskId)] } as const;
    case 'archive-project':
    case 'delete-project': return { action: intent.action, subjects: [state.projects[intent.projectId]?.name] } as const;
    case 'delete-tag': return { action: intent.action, subjects: [state.tags[intent.tagId]?.name] } as const;
    case 'delete-note': return { action: intent.action, subjects: [state.notes[intent.noteId]?.content] } as const;
    case 'delete-habit': return { action: intent.action, subjects: [state.habits[intent.habitId]?.name] } as const;
    case 'delete-filter': return { action: intent.action, subjects: [state.filters[intent.filterId]?.name] } as const;
    case 'delete-section': return { action: intent.action, subjects: [state.sections[intent.sectionId]?.name] } as const;
    case 'delete-reminder': {
      const reminder = state.reminders[intent.reminderId];
      return { action: intent.action, subjects: [reminder && task(reminder.taskId)], at: reminder?.triggerAt } as const;
    }
    case 'delete-event':
    case 'archive-event': return { action: intent.action, subjects: [state.events[intent.eventId]?.title] } as const;
    case 'delete-task-comment': return { action: intent.action, subjects: [state.comments[intent.commentId]?.body] } as const;
    case 'remove-attachment': return { action: intent.action, subjects: [state.attachments[intent.attachmentId]?.fileName] } as const;
    case 'add-task-comment': return { action: intent.action, subjects: [task(intent.taskId), intent.body] } as const;
    case 'update-note': return { action: intent.action, subjects: [state.notes[intent.noteId]?.content, intent.content] } as const;
    case 'update-event': return { action: intent.action, subjects: [state.events[intent.eventId]?.title, ...Object.values(intent.fields).map(String)] } as const;
    case 'remember-memory': return { action: intent.action, subjects: [intent.text] } as const;
    default: return undefined;
  }
}
