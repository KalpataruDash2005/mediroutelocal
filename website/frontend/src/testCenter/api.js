export function createTestCenterApi(getToken) {
  async function request(method, path, body) {
    const token = getToken();
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;

    const res = await fetch(`/v1/test-center${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok) {
      const msg = payload?.error?.message || `Request failed (${res.status})`;
      const err = new Error(msg);
      err.status = res.status;
      err.code = payload?.error?.code;
      throw err;
    }
    return payload?.data ?? payload;
  }

  return {
    getOverview: () => request('GET', '/overview'),
    getMonitoring: () => request('GET', '/monitoring'),
    getHealthReady: async () => {
      const res = await fetch('/health/ready', { signal: AbortSignal.timeout(5000) });
      return res.json().catch(() => ({ status: 'unreachable' }));
    },
    listScenarios: (params = '') => request('GET', `/scenarios${params}`),
    createScenario: (data) => request('POST', '/scenarios', data),
    updateScenario: (id, data) => request('PATCH', `/scenarios/${id}`, data),
    duplicateScenario: (id) => request('POST', `/scenarios/${id}/duplicate`),
    listGroups: () => request('GET', '/groups'),
    createGroup: (data) => request('POST', '/groups', data),
    updateGroup: (id, data) => request('PATCH', `/groups/${id}`, data),
    executeGroup: (id) => request('POST', `/groups/${id}/execute`),
    listSimulations: () => request('GET', '/simulations'),
    initSimulation: (data) => request('POST', '/simulations', data),
    getSimulation: (id) => request('GET', `/simulations/${id}`),
    tickSimulation: (id, data) => request('POST', `/simulations/${id}/tick`, data),
    listExecutions: (params = '') => request('GET', `/executions${params}`),
    executeScenario: (data) => request('POST', '/executions', data),
    getExecution: (id) => request('GET', `/executions/${id}`),
    cancelExecution: (id) => request('POST', `/executions/${id}/cancel`),
    recoverStaleExecutions: () => request('POST', '/executions/recover-stale'),
    listFindings: (params = '') => request('GET', `/findings${params}`),
    createFinding: (data) => request('POST', '/findings', data),
    updateFinding: (id, data) => request('PATCH', `/findings/${id}`, data),
    listNotes: (params = '') => request('GET', `/notes${params}`),
    createNote: (data) => request('POST', '/notes', data),
    updateNote: (id, data) => request('PATCH', `/notes/${id}`, data),
    listSecurityChecks: () => request('GET', '/security/checks'),
    runSecurityChecks: () => request('POST', '/security/run'),
    listPerfRuns: () => request('GET', '/performance/runs'),
    runPerfTest: (data) => request('POST', '/performance/run', data),
  };
}
