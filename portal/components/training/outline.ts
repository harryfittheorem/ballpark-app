import type { Lesson, LessonAttachment } from '@/lib/training/types';

export type Topic = { key: string; title: string; steps: { lesson: Lesson; index: number }[] };

/** Consecutive steps that share a section form a topic, matching Trainual's subject → topic → step outline. */
export function topicsOf(lessons: Lesson[]): Topic[] {
  const topics: Topic[] = [];
  lessons.forEach((lesson, index) => {
    const key = lesson.sectionId || lesson.section || 'General';
    const last = topics.at(-1);
    if (last && last.key === key) last.steps.push({ lesson, index });
    else topics.push({ key, title: lesson.section || 'General', steps: [{ lesson, index }] });
  });
  return topics;
}

/** Uploads on a step, including the single private file older lessons used. */
export function stepUploads(lesson: Lesson): LessonAttachment[] {
  const list = [...(lesson.attachments ?? [])];
  if (lesson.assetId && !list.some(a => a.assetId === lesson.assetId)) {
    list.unshift({ assetId: lesson.assetId, filename: lesson.kind === 'video' ? 'Training video' : 'Attached file', mime: lesson.kind === 'video' ? 'video/mp4' : 'application/octet-stream' });
  }
  return list;
}
