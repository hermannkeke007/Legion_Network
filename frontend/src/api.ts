import type {
  AutomationPlaybook,
  AutomationRun,
  AutomationTargetResult,
  CommentItem,
  DiscoveredDevice,
  DowntimeItem,
  FingerprintResult,
  Host,
  HostTemplate,
  Incident,
  LocalSubnet,
  MetricsResponse,
  NotificationChannel,
  NotificationLog,
  OverviewData,
  Service,
  SlaReport,
  SnmpInterfaceItem,
  SnmpPreset,
  SshCredential,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const body = await res.json();
      if (body?.detail) msg = typeof body.detail === 'string' ? body.detail : JSON.stringify(body.detail);
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getOverview: () => request<OverviewData>('/api/overview'),

  // Hosts
  listHosts: (params?: { group?: string; status?: string; search?: string }) => {
    const q = new URLSearchParams();
    if (params?.group) q.set('group', params.group);
    if (params?.status) q.set('status', params.status);
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return request<Host[]>(`/api/hosts${qs ? `?${qs}` : ''}`);
  },
  createHost: (data: Record<string, unknown>) =>
    request<Host>('/api/hosts', { method: 'POST', body: JSON.stringify(data) }),
  updateHost: (id: number, data: Record<string, unknown>) =>
    request<Host>(`/api/hosts/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteHost: (id: number) => request(`/api/hosts/${id}`, { method: 'DELETE' }),
  forceHostCheck: (id: number) => request(`/api/hosts/${id}/check`, { method: 'POST' }),
  saveHostSshCredentials: (
    hostId: number,
    data: { username: string; password: string; enable_password: string; port: number }
  ) =>
    request<{ saved: boolean; ssh_credential_id: number; ssh_credential_name: string }>(
      `/api/hosts/${hostId}/ssh-credentials`,
      { method: 'POST', body: JSON.stringify(data) }
    ),

  // Services
  listServices: (params?: {
    host_id?: number;
    status?: string;
    check_type?: string;
    host_group?: string;
    unhandled?: boolean;
    search?: string;
  }) => {
    const q = new URLSearchParams();
    if (params?.host_id) q.set('host_id', String(params.host_id));
    if (params?.status) q.set('status', params.status);
    if (params?.check_type) q.set('check_type', params.check_type);
    if (params?.host_group) q.set('host_group', params.host_group);
    if (params?.unhandled) q.set('unhandled', 'true');
    if (params?.search) q.set('search', params.search);
    const qs = q.toString();
    return request<Service[]>(`/api/services${qs ? `?${qs}` : ''}`);
  },
  getService: (id: number) => request<Service>(`/api/services/${id}`),
  createService: (data: Record<string, unknown>) =>
    request<Service>('/api/services', { method: 'POST', body: JSON.stringify(data) }),
  deleteService: (id: number) => request(`/api/services/${id}`, { method: 'DELETE' }),
  forceServiceCheck: (id: number) => request(`/api/services/${id}/check`, { method: 'POST' }),
  setSimProfile: (id: number, sim_profile: 'healthy' | 'warning' | 'critical' | 'flapping') =>
    request(`/api/services/${id}/sim-profile`, {
      method: 'POST',
      body: JSON.stringify({ sim_profile }),
    }),
  acknowledgeService: (id: number, author: string, comment: string) =>
    request(`/api/services/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ author, comment }),
    }),
  unacknowledgeService: (id: number) =>
    request(`/api/services/${id}/unacknowledge`, { method: 'POST' }),
  getServiceMetrics: (id: number, hours = 24) =>
    request<MetricsResponse>(`/api/services/${id}/metrics?hours=${hours}`),

  // SNMP
  getSnmpPresets: () => request<SnmpPreset[]>('/api/snmp/presets'),
  querySnmp: (data: Record<string, unknown>) =>
    request<{ mode: string; host: string; simulated: boolean; varbinds: Array<{ oid: string; type: string; value: unknown }> }>(
      '/api/snmp/query',
      { method: 'POST', body: JSON.stringify(data) }
    ),

  // Incidents, Comments, Downtimes
  listIncidents: (status?: string) =>
    request<Incident[]>(`/api/incidents${status && status !== 'ALL' ? `?status=${status}` : ''}`),
  acknowledgeIncident: (id: number, author: string, comment: string) =>
    request(`/api/incidents/${id}/acknowledge`, {
      method: 'POST',
      body: JSON.stringify({ author, comment }),
    }),
  listComments: () => request<CommentItem[]>('/api/comments'),
  addComment: (host_id: number, service_id: number | null, author: string, content: string) =>
    request<CommentItem>('/api/comments', {
      method: 'POST',
      body: JSON.stringify({ host_id, service_id, author, content }),
    }),
  listDowntimes: () => request<DowntimeItem[]>('/api/downtimes'),
  createDowntime: (data: {
    host_id: number;
    service_id: number | null;
    author: string;
    reason: string;
    duration_minutes: number;
  }) => request<DowntimeItem>('/api/downtimes', { method: 'POST', body: JSON.stringify(data) }),
  cancelDowntime: (id: number) => request(`/api/downtimes/${id}`, { method: 'DELETE' }),

  // SLA
  getSla: (period_hours = 24, sla_target = 99.5) =>
    request<SlaReport>(`/api/sla?period_hours=${period_hours}&sla_target=${sla_target}`),

  // Notifications
  listChannels: () => request<NotificationChannel[]>('/api/notifications/channels'),
  createChannel: (data: Record<string, unknown>) =>
    request<NotificationChannel>('/api/notifications/channels', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  updateChannel: (id: number, data: Record<string, unknown>) =>
    request<NotificationChannel>(`/api/notifications/channels/${id}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  deleteChannel: (id: number) => request(`/api/notifications/channels/${id}`, { method: 'DELETE' }),
  testChannel: (id: number) =>
    request<{ success: boolean; error: string }>(`/api/notifications/channels/${id}/test`, {
      method: 'POST',
    }),
  listNotificationLogs: () => request<NotificationLog[]>('/api/notifications/logs'),

  // Templates & Network Discovery
  listTemplates: () => request<HostTemplate[]>('/api/templates'),
  applyTemplate: (hostId: number, templateId: string) =>
    request<{ created_services: string[]; skipped_services: string[] }>(
      `/api/hosts/${hostId}/apply-template`,
      { method: 'POST', body: JSON.stringify({ template_id: templateId }) }
    ),
  getLocalSubnets: () => request<LocalSubnet[]>('/api/discovery/local-subnets'),
  fingerprintHost: (data: {
    address: string;
    snmp_community?: string;
    snmp_version?: '1' | '2c';
    snmp_port?: number;
  }) =>
    request<FingerprintResult>('/api/discovery/fingerprint', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  scanSubnet: (data: {
    target: string;
    snmp_community: string;
    snmp_version: '1' | '2c';
    snmp_port: number;
    probe_snmp: boolean;
    probe_ports: boolean;
  }) =>
    request<{
      target: string;
      scanned_count: number;
      found_count: number;
      duration_sec: number;
      devices: DiscoveredDevice[];
    }>('/api/discovery/scan', { method: 'POST', body: JSON.stringify(data) }),
  importDiscoveredHosts: (hosts: Array<Record<string, unknown>>) =>
    request<{ imported_count: number; skipped_count: number }>('/api/discovery/import', {
      method: 'POST',
      body: JSON.stringify({ hosts }),
    }),
  discoverSnmpInterfaces: (data: {
    host: string;
    community: string;
    port: number;
    version: '1' | '2c';
  }) =>
    request<{
      host: string;
      sys_name: string;
      sys_descr: string;
      interface_count: number;
      interfaces: SnmpInterfaceItem[];
    }>('/api/discovery/snmp-interfaces', { method: 'POST', body: JSON.stringify(data) }),
  importSnmpInterfaces: (
    host_id: number,
    interfaces: Array<{
      if_index: string;
      name: string;
      alias: string;
      monitor_status: boolean;
      monitor_traffic: boolean;
    }>
  ) =>
    request<{ created_count: number; skipped_count: number }>(
      '/api/discovery/snmp-interfaces/import',
      { method: 'POST', body: JSON.stringify({ host_id, interfaces }) }
    ),

  // SSH Console, Vault & Multi-Router Automation
  getSshClients: () =>
    request<{ putty_available: boolean; openssh_available: boolean }>('/api/ssh/clients'),
  launchExternalSsh: (data: {
    host: string;
    port: number;
    username: string;
    client: 'putty' | 'openssh';
  }) =>
    request<{ launched: boolean; client: string; target: string; port: number }>(
      '/api/ssh/launch-external',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  listSshCredentials: () => request<SshCredential[]>('/api/ssh/credentials'),
  createSshCredential: (data: {
    name: string;
    username: string;
    password: string;
    enable_password: string;
    port: number;
    device_mode: 'cisco' | 'linux';
    description: string;
  }) =>
    request<SshCredential>('/api/ssh/credentials', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
  deleteSshCredential: (id: number) =>
    request(`/api/ssh/credentials/${id}`, { method: 'DELETE' }),
  listPlaybooks: () => request<AutomationPlaybook[]>('/api/automation/playbooks'),
  executeAutomation: (data: Record<string, unknown>) =>
    request<{
      run_id: number;
      title: string;
      device_mode: string;
      total_targets: number;
      success_count: number;
      failed_count: number;
      duration_ms: number;
      results: AutomationTargetResult[];
    }>('/api/automation/execute', { method: 'POST', body: JSON.stringify(data) }),
  listAutomationHistory: () => request<AutomationRun[]>('/api/automation/history'),
};
