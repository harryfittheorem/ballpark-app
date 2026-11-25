'use client';

import { useEffect } from 'react';
import { clearTrainingCache } from './api';

/** Drops cached training data when the user leaves the Training section (e.g. signs out). */
export function TrainingCacheScope() {
  useEffect(() => () => clearTrainingCache(), []);
  return null;
}
