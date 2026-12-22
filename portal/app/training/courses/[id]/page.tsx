import { ownerPage } from '@/lib/owner/scope';
import { Suspense } from 'react';
import TrainingApp from '@/components/training/TrainingApp';
import TrainingLoading from '../../loading';
function TrainingCoursePage() {return <Suspense fallback={<TrainingLoading/>}><TrainingApp /></Suspense>;}

export default ownerPage(TrainingCoursePage);
