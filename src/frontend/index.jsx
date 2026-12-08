import React, { useEffect, useState } from 'react';
import ForgeReconciler, { Heading, SectionMessage, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const App = () => {
  const [state, setState] = useState({ loading: true });

  useEffect(() => {
    invoke('health')
      .then((data) => setState({ loading: false, data }))
      .catch((error) => setState({ loading: false, error: String(error?.message || error) }));
  }, []);

  return (
    <Stack space="space.200">
      <Heading size="large">RetakeRadar</Heading>
      <Text>See what a script change breaks before it ships.</Text>
      {state.loading && <Spinner label="Checking the app backend" />}
      {state.error && (
        <SectionMessage appearance="error" title="Backend not reachable">
          <Text>{state.error}</Text>
        </SectionMessage>
      )}
      {state.data && (
        <SectionMessage appearance="success" title="Setup works">
          <Text>Backend is running (core {state.data.core}). The dashboard arrives in Phase 2–3.</Text>
        </SectionMessage>
      )}
    </Stack>
  );
};

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
