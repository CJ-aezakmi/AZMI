import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import './index.css'
import 'flag-icons/css/flag-icons.min.css'
import { restoreIfEmpty } from './lib/durableStore'

// Временная глобальная функция для отключения аккаунта Proxys.io (для записи видео)
(window as any).proxysLogout = () => {
  localStorage.removeItem('proxys_api_key');
  localStorage.removeItem('proxys_order_meta');
};

// Пустое хранилище WebView (переустановка, сбой) — сначала возвращаем данные из файла-страховки
restoreIfEmpty().finally(() => {
  ReactDOM.createRoot(document.getElementById('root')!).render(
    <React.StrictMode>
      <App />
    </React.StrictMode>,
  );
});