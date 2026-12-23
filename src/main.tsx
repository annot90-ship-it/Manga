import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { initializeMangaAiUnifiedStore } from './utils/mangaAiUnifiedStore';

const root = createRoot(document.getElementById('root')!);
const mountApp = () => root.render(<App />);

void initializeMangaAiUnifiedStore()
  .then(mountApp)
  .catch((error) => {
    console.error('Не удалось инициализировать общее хранилище Manga AI:', error);
    mountApp();
  });
