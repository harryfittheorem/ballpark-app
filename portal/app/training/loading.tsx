import { Loading } from '@/components/training/ui';
import styles from '@/components/training/training.module.css';

export default function TrainingLoading() {
  return <div className={styles.app}><Loading/></div>;
}
