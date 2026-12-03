import { Suspense } from 'react';
import TrainingApp from '@/components/training/TrainingApp';
import TrainingLoading from '../../loading';
export default function TrainingCoursePage() {return <Suspense fallback={<TrainingLoading/>}><TrainingApp /></Suspense>;}
