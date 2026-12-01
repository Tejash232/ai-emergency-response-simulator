import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { SimulationProvider } from './context/SimulationContext';
import { MockTransport } from './services/mockTransport';

// Leaflet needs a real layout engine; the map is covered by manual/browser testing.
vi.mock('./components/map/CityMap', () => ({ CityMap: () => <div data-testid="city-map" /> }));

let transport: MockTransport;

function renderApp(path = '/') {
  transport = new MockTransport(60_000);
  return render(
    <MemoryRouter initialEntries={[path]}>
      <SimulationProvider transport={transport}>
        <App />
      </SimulationProvider>
    </MemoryRouter>,
  );
}

afterEach(() => transport?.dispose());

describe('dashboard', () => {
  it('shows the disclaimer and demo-mode notice', async () => {
    renderApp();
    expect(screen.getByRole('note')).toHaveTextContent('SIMULATION ESTIMATE — NOT FOR REAL DISPATCH');
    expect(await screen.findByText(/demo mode/i)).toBeInTheDocument();
  });

  it('defaults automatic incident generation off and applies the selected setting to a new run', async () => {
    renderApp();
    const user = userEvent.setup();
    const toggle = await screen.findByRole('checkbox', { name: 'Automatic Incident Generation' });
    expect(toggle).not.toBeChecked();
    expect(screen.getByText(/OFF: only manually created incidents/i)).toBeInTheDocument();
    await user.click(toggle);
    expect(screen.getByText(/ON: synthetic incidents arrive during ticks/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /new run/i }));
    await waitFor(() => expect(screen.getByText(/Active auto incidents: ON/i)).toBeInTheDocument());
  });

  it('steps the simulation one tick at a time', async () => {
    renderApp();
    const user = userEvent.setup();
    await waitFor(() => expect(screen.getByRole('button', { name: /step/i })).toBeEnabled());
    expect(screen.getByTestId('tick')).toHaveTextContent('0');
    await user.click(screen.getByRole('button', { name: /step/i }));
    await waitFor(() => expect(screen.getByTestId('tick')).toHaveTextContent('1'));
    await user.click(screen.getByRole('button', { name: /step/i }));
    await waitFor(() => expect(screen.getByTestId('tick')).toHaveTextContent('2'));
    await user.click(screen.getByRole('button', { name: /reset/i }));
    await waitFor(() => expect(screen.getByTestId('tick')).toHaveTextContent('0'));
  });

  it('creates an incident and dispatches an ambulance on the next tick', async () => {
    renderApp('/incidents');
    const user = userEvent.setup();
    const form = await screen.findByRole('form', { name: /create incident/i });
    await waitFor(() => expect(within(form).getAllByRole('option').length).toBeGreaterThan(5));
    await user.selectOptions(within(form).getByLabelText(/location/i), '12');
    await user.selectOptions(within(form).getByLabelText(/severity/i), 'CRITICAL');
    await user.click(within(form).getByRole('button', { name: /create incident/i }));
    expect(await screen.findByRole('status')).toHaveTextContent(/CRITICAL incident created at node 12/);

    await user.click(screen.getByRole('button', { name: /step/i }));
    // Ambulance 5 is parked at node 12, so it is assigned and arrives within the tick.
    await waitFor(() => expect(screen.getAllByText(/^(En route|Arrived)$/).length).toBeGreaterThan(0));
    expect(screen.getByText('A5')).toBeInTheDocument();
  });

  it('runs a policy comparison on the evaluation page', async () => {
    renderApp('/evaluation');
    const user = userEvent.setup();
    const seeds = await screen.findByLabelText(/^seeds$/i);
    fireEvent.change(seeds, { target: { value: '2' } });
    await user.click(screen.getByRole('button', { name: /run comparison/i }));
    expect(await screen.findByText(/per-seed runs/i, {}, { timeout: 5000 })).toBeInTheDocument();
    expect(screen.getByText(/mean ± SD over 2 seeds/i)).toBeInTheDocument();
  });
});
