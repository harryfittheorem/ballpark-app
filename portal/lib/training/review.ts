import type { CourseContent } from './types';

export function sourceReviewState(content: CourseContent) {
  const warnings = (content.sourceReview?.warnings.length || 0) + content.lessons.reduce((count, lesson) => count + (lesson.sourceWarnings?.length || 0) + (lesson.references?.filter(r => r.status === 'unavailable').length || 0), 0);
  if (content.sourceReview?.tests.length) return 'Answer-key review required';
  if (warnings) return 'Source review required';
  return content.sourceReview ? 'Source imported · verify before publishing' : 'No source review recorded';
}
