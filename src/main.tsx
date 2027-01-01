import { createRoot } from 'react-dom/client';
import '@fontsource-variable/archivo/standard.css';
import '@fontsource-variable/red-hat-mono/wght.css';
import './styles.css';
import { Guard } from './ui/Guard';

createRoot(document.getElementById('root')!).render(<Guard />);
