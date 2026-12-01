import { Route, Routes } from 'react-router-dom';
import { AppShell } from './components/layout/AppShell';
import { DecisionsPage } from './pages/DecisionsPage';
import { EvaluationPage } from './pages/EvaluationPage';
import { FleetPage } from './pages/FleetPage';
import { HospitalsPage } from './pages/HospitalsPage';
import { IncidentsPage } from './pages/IncidentsPage';
import { LiveMapPage } from './pages/LiveMapPage';
import { NotFoundPage } from './pages/NotFoundPage';
import { OverviewPage } from './pages/OverviewPage';

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route index element={<OverviewPage />} />
        <Route path="map" element={<LiveMapPage />} />
        <Route path="incidents" element={<IncidentsPage />} />
        <Route path="fleet" element={<FleetPage />} />
        <Route path="hospitals" element={<HospitalsPage />} />
        <Route path="decisions" element={<DecisionsPage />} />
        <Route path="evaluation" element={<EvaluationPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  );
}
