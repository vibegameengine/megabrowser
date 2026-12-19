import { createRoot } from 'react-dom/client';
import { App } from './app/App.tsx';
import { I18nProvider } from './i18n/i18n.tsx';
import { createShellRuntime } from './features/shell/shellRuntime.ts';

void createShellRuntime().then((runtime) => {
  createRoot(document.getElementById('app')!).render(
    <I18nProvider>
      <App runtime={runtime} />
    </I18nProvider>,
  );
});
