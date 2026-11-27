import React, { useEffect, useState } from 'react';
import ReactDOM from 'react-dom/client';
import { view } from '@forge/bridge';
import IssuePanel from './components/IssuePanel';
import GlobalDashboard from './components/GlobalDashboard';
import './styles.css';

function Root() {
  const [context, setContext] = useState(null);

  useEffect(() => {
    view.getContext()
      .then(ctx => setContext(ctx))
      .catch(err => {
        console.warn('Bridge context unavailable, using fallback:', err);
        setContext({ moduleKey: 'aegis-issue-panel' });
      });
  }, []);

  if (!context) {
    return (
      <div className="p-6 text-center text-xs text-slate-400 font-sans">
        Initializing Aegis Shield interface...
      </div>
    );
  }

  if (context.moduleKey === 'aegis-global-vault') {
    return <GlobalDashboard context={context} />;
  }

  return <IssuePanel context={context} />;
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Root />
  </React.StrictMode>
);
