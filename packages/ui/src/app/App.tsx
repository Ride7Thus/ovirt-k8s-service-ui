import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import { Layout } from './Layout';
import { Login } from '../pages/Login';
import { NoToken, WaitingForToken } from '../pages/AuthScreens';
import { Dashboard } from '../pages/Dashboard';
import { ClustersSection } from '../pages/clusters/Clusters';
import { ServiceInfo } from '../pages/ServiceInfo';
import { Versions } from '../pages/Versions';

export function App() {
  const { state } = useAuth();
  if (state.status === 'waiting') return <WaitingForToken />;
  if (state.status === 'error') return <NoToken />;
  if (state.status === 'login') return <Login />;
  return (
    <Layout>
      <Routes>
        <Route path="/" element={<Navigate to="/dashboard" replace />} />
        <Route path="/dashboard" element={<Dashboard />} />
        <Route path="/clusters/*" element={<ClustersSection />} />
        <Route path="/versions" element={<Versions />} />
        <Route path="/service" element={<ServiceInfo />} />
        <Route path="*" element={<Navigate to="/dashboard" replace />} />
      </Routes>
    </Layout>
  );
}
