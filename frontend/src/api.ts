import type {
  AutomationPlaybook,
  AutomationRun,
  AutomationTargetResult,
  CommentItem,
  ConfigBackup,
  ConfigDiffResponse,
  DiscoveredDevice,
  DowntimeItem,
  FingerprintResult,
  Host,
  HostInventoryItem,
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
  SyslogMessage,
  TopologyData,
} from './types';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('legion_auth_token') || '';
  const authHeaders: Record<string, string> = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(path, {
    headers: { 'Content-Type': 'application/json', ...authHeaders, ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    if (res.status === 401) {
      window.dispatchEvent(new CustomEvent('legion-auth-required'));
    }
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
  deleteHostSshCredentials: (hostId: number) =>
    request<{ deleted: boolean; host_id: number; erased_vault_profile: boolean }>(
      `/api/hosts/${hostId}/ssh-credentials`,
      { method: 'DELETE' }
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
  getEscalationPolicy: () =>
    request<{ enabled: boolean; delay_minutes: number; channel_ids: number[] }>(
      '/api/notifications/escalation'
    ),
  saveEscalationPolicy: (data: {
    enabled: boolean;
    delay_minutes: number;
    channel_ids: number[];
  }) =>
    request<{ enabled: boolean; delay_minutes: number; channel_ids: number[] }>(
      '/api/notifications/escalation',
      { method: 'PUT', body: JSON.stringify(data) }
    ),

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

  // Topology Map
  getTopology: () => request<TopologyData>('/api/topology'),
  saveTopologyNode: (hostId: number, x: number, y: number, icon = 'auto', ports?: string[]) =>
    request(`/api/topology/nodes/${hostId}`, {
      method: 'PUT',
      body: JSON.stringify({ x, y, icon, ...(ports !== undefined ? { ports } : {}) }),
    }),
  createCustomTopologyNode: (data: {
    name: string;
    subtitle: string;
    icon: string;
    ports?: string[];
    x?: number;
    y?: number;
  }) => request('/api/topology/custom-nodes', { method: 'POST', body: JSON.stringify(data) }),
  updateCustomTopologyNode: (
    id: number,
    data: { name?: string; subtitle?: string; icon?: string; ports?: string[]; x?: number; y?: number }
  ) => request(`/api/topology/custom-nodes/${id}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteCustomTopologyNode: (id: number) =>
    request(`/api/topology/custom-nodes/${id}`, { method: 'DELETE' }),
  autoLayoutTopology: () => request('/api/topology/auto-layout', { method: 'POST' }),
  createTopologyLink: (data: {
    source_key: string;
    target_key: string;
    source_port?: string;
    target_port?: string;
    label?: string;
    bandwidth: string;
  }) => request('/api/topology/links', { method: 'POST', body: JSON.stringify(data) }),
  deleteTopologyLink: (linkId: number) =>
    request(`/api/topology/links/${linkId}`, { method: 'DELETE' }),
  updateTopologyLink: (
    linkId: number,
    data: { bandwidth?: string; label?: string; source_port?: string; target_port?: string }
  ) =>
    request(`/api/topology/links/${linkId}`, {
      method: 'PUT',
      body: JSON.stringify(data),
    }),
  createTopologyZone: (data: {
    label: string;
    color: string;
    x?: number;
    y?: number;
    width?: number;
    height?: number;
  }) => request('/api/topology/zones', { method: 'POST', body: JSON.stringify(data) }),
  updateTopologyZone: (
    zoneId: number,
    data: { label?: string; color?: string; x?: number; y?: number; width?: number; height?: number }
  ) => request(`/api/topology/zones/${zoneId}`, { method: 'PUT', body: JSON.stringify(data) }),
  deleteTopologyZone: (zoneId: number) =>
    request(`/api/topology/zones/${zoneId}`, { method: 'DELETE' }),
  syncHostSnmpTraffic: (hostId: number) =>
    request<{
      host_id: number;
      host_name: string;
      interfaces_found: number;
      created_count: number;
      skipped_count: number;
      created_interfaces: string[];
    }>(`/api/topology/hosts/${hostId}/sync-snmp-traffic`, { method: 'POST' }),
  autoDiscoverTopologyLinks: (data?: {
    community?: string;
    port?: number;
    version?: '1' | '2c';
    timeout?: number;
  }) =>
    request<{
      scanned_hosts: number;
      snmp_responsive: number;
      links_discovered: number;
      links_created: number;
      details: Array<{ protocol: string; source: string; target: string; remote_port: string }>;
    }>('/api/topology/auto-discover-links', {
      method: 'POST',
      body: JSON.stringify(data || { community: 'public' }),
    }),

  // Config Backups & Diff
  listBackups: (hostId?: number) =>
    request<ConfigBackup[]>(`/api/backups${hostId ? `?host_id=${hostId}` : ''}`),
  getBackupDetail: (id: number) => request<ConfigBackup>(`/api/backups/${id}`),
  diffBackups: (leftId: number, rightId: number) =>
    request<ConfigDiffResponse>(`/api/backups/diff?left_id=${leftId}&right_id=${rightId}`),
  runSshBackups: (data: Record<string, unknown>) =>
    request<{ total: number; success_count: number; results: Array<Record<string, unknown>> }>(
      '/api/backups/run',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  createManualBackup: (data: {
    host_id: number | null;
    host_name: string;
    address: string;
    config_text: string;
  }) => request<ConfigBackup>('/api/backups/manual', { method: 'POST', body: JSON.stringify(data) }),
  deleteBackup: (id: number) => request(`/api/backups/${id}`, { method: 'DELETE' }),

  // Diagnostic Tools & Syslog
  runTraceroute: (target: string, max_hops = 15) =>
    request<{
      target: string;
      duration_sec: number;
      hops: Array<{ hop: number; ip: string; rtt_ms: number | null; raw: string }>;
      raw_output: string;
    }>('/api/tools/traceroute', { method: 'POST', body: JSON.stringify({ target, max_hops }) }),
  runPortScan: (target: string) =>
    request<{
      target: string;
      scanned: number;
      open_count: number;
      duration_sec: number;
      open_ports: Array<{ port: number; service: string; open: boolean; latency_ms: number | null }>;
      all_ports: Array<{ port: number; service: string; open: boolean; latency_ms: number | null }>;
    }>('/api/tools/port-scan', { method: 'POST', body: JSON.stringify({ target }) }),
  runDnsLookup: (target: string) =>
    request<{ target: string; ipv4: string[]; ipv6: string[]; ptr: string; duration_ms: number }>(
      '/api/tools/dns-lookup',
      { method: 'POST', body: JSON.stringify({ target }) }
    ),
  runSslInspect: (target: string, port = 443) =>
    request<{
      hostname: string;
      port: number;
      subject: string;
      issuer: string;
      expires_at: string;
      days_left: number;
      tls_version: string;
      cipher: string;
      verified: boolean;
      sans: string[];
    }>('/api/tools/ssl-inspect', { method: 'POST', body: JSON.stringify({ target, port }) }),
  listSyslog: (severity = 'ALL', search = '') => {
    const q = new URLSearchParams();
    if (severity && severity !== 'ALL') q.set('severity', severity);
    if (search.trim()) q.set('search', search.trim());
    return request<{
      status: { running: boolean; port: number; received_count: number };
      messages: SyslogMessage[];
    }>(`/api/syslog?${q.toString()}`);
  },
  startSyslog: (port: number) =>
    request('/api/syslog/start', { method: 'POST', body: JSON.stringify({ port }) }),
  stopSyslog: () => request('/api/syslog/stop', { method: 'POST' }),
  sendTestSyslog: () => request('/api/syslog/test', { method: 'POST' }),
  clearSyslog: () => request('/api/syslog', { method: 'DELETE' }),

  // Update existing service thresholds & intervals
  updateService: (serviceId: number, data: Record<string, unknown>) =>
    request<Service>(`/api/services/${serviceId}`, { method: 'PUT', body: JSON.stringify(data) }),

  // SLA Email & Recurring Schedule
  sendSlaEmail: (data: { period_hours: number; sla_target: number; channel_id?: number | null }) =>
    request<{ sent: boolean; channel_name: string; to_email: string; filename: string }>(
      '/api/sla/send-email',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  getSlaSchedule: () =>
    request<{
      enabled: boolean;
      frequency: 'daily' | 'weekly';
      day_of_week: number;
      hour: number;
      minute: number;
      period_hours: number;
      sla_target: number;
      channel_id: number | null;
      last_run_at: string;
      last_status: string;
    }>('/api/sla/schedule'),
  updateSlaSchedule: (data: Record<string, unknown>) =>
    request('/api/sla/schedule', { method: 'PUT', body: JSON.stringify(data) }),

  // Scheduled Config Backups & Drift Alerts
  getBackupSchedule: () =>
    request<{
      enabled: boolean;
      hour: number;
      minute: number;
      command: string;
      alert_on_drift: boolean;
      last_run_at: string;
      last_status: string;
    }>('/api/backups/schedule'),
  updateBackupSchedule: (data: Record<string, unknown>) =>
    request('/api/backups/schedule', { method: 'PUT', body: JSON.stringify(data) }),
  runScheduledBackupNow: () =>
    request<{ total: number; success_count: number; drift_count: number; results: Array<Record<string, unknown>> }>(
      '/api/backups/run-scheduled-now',
      { method: 'POST' }
    ),

  // Optional Login / Password Auth
  getAuthStatus: () =>
    request<{ enabled: boolean; authenticated: boolean; username: string }>('/api/auth/status'),
  setupAuth: (username: string, password: string) =>
    request<{ enabled: boolean; authenticated: boolean; username: string; token: string }>(
      '/api/auth/setup',
      { method: 'POST', body: JSON.stringify({ username, password }) }
    ),
  loginAuth: (username: string, password: string) =>
    request<{ enabled: boolean; authenticated: boolean; username: string; token: string }>(
      '/api/auth/login',
      { method: 'POST', body: JSON.stringify({ username, password }) }
    ),
  disableAuth: (password: string) =>
    request<{ enabled: boolean; authenticated: boolean }>('/api/auth/disable', {
      method: 'POST',
      body: JSON.stringify({ password }),
    }),

  // Hardware & Asset SNMP Inventory
  getInventory: () =>
    request<{ total: number; snmp_ok_count: number; vendors: string[]; items: HostInventoryItem[] }>(
      '/api/inventory'
    ),
  scanInventory: () =>
    request<{ total: number; snmp_ok_count: number; vendors: string[]; items: HostInventoryItem[] }>(
      '/api/inventory/scan',
      { method: 'POST' }
    ),

  // 1-click System Backup & Restore (.zip / encrypted .legionbak) + Off-Site SFTP 3-2-1
  getSftpBackupConfig: () =>
    request<{
      enabled: boolean;
      host: string;
      port: number;
      username: string;
      has_password: boolean;
      remote_dir: string;
      include_secrets: boolean;
      has_encrypt_password: boolean;
      frequency: 'daily' | 'weekly';
      last_push_at: string;
      last_status: string;
    }>('/api/system/backup/sftp-config'),
  saveSftpBackupConfig: (data: Record<string, unknown>) =>
    request('/api/system/backup/sftp-config', { method: 'PUT', body: JSON.stringify(data) }),
  pushSftpBackupNow: () =>
    request<{ uploaded: boolean; host: string; remote_path: string; filename: string; size_bytes: number }>(
      '/api/system/backup/sftp-push',
      { method: 'POST' }
    ),
  restoreSystemBackup: (filename: string, zip_base64: string, decrypt_password = '') =>
    request<{
      restored: boolean;
      was_encrypted?: boolean;
      has_vault_key: boolean;
      hosts_count: number;
      services_count: number;
      links_count: number;
      zones_count: number;
      channels_count: number;
    }>('/api/system/restore', {
      method: 'POST',
      body: JSON.stringify({ filename, zip_base64, decrypt_password }),
    }),

  // Phase 2: RBAC Users, Audit Logs, Recurring Maintenance & Multi-Host Comparison
  listUsers: () =>
    request<Array<{ id: number; username: string; role: 'admin' | 'operator' | 'viewer'; enabled: number; created_at: string }>>(
      '/api/auth/users'
    ),
  createUser: (data: { username: string; password: string; role: 'admin' | 'operator' | 'viewer' }) =>
    request<{ id: number; username: string; role: string; enabled: number; created_at: string }>(
      '/api/auth/users',
      { method: 'POST', body: JSON.stringify(data) }
    ),
  deleteUser: (id: number) => request(`/api/auth/users/${id}`, { method: 'DELETE' }),
  listAuditLogs: (search = '', limit = 150) =>
    request<
      Array<{
        id: number;
        username: string;
        role: string;
        action: string;
        target: string;
        ip_address: string;
        status_code: number;
        details: string;
        created_at: string;
      }>
    >(`/api/auth/audit-logs?limit=${limit}${search ? `&search=${encodeURIComponent(search)}` : ''}`),
  listRecurringDowntimes: () =>
    request<
      Array<{
        id: number;
        name: string;
        host_id: number;
        host_name: string;
        service_id: number | null;
        service_name: string | null;
        day_of_week: number;
        start_hhmm: string;
        duration_minutes: number;
        reason: string;
        enabled: number;
        last_applied_date: string;
      }>
    >('/api/downtimes/recurring'),
  createRecurringDowntime: (data: {
    name: string;
    host_id: number;
    service_id?: number | null;
    day_of_week: number;
    start_hhmm: string;
    duration_minutes: number;
    reason: string;
  }) =>
    request('/api/downtimes/recurring', { method: 'POST', body: JSON.stringify(data) }),
  deleteRecurringDowntime: (id: number) =>
    request(`/api/downtimes/recurring/${id}`, { method: 'DELETE' }),
  compareServices: (serviceIds: number[], hours = 24) =>
    request<{
      hours: number;
      series: Array<{
        service_id: number;
        label: string;
        host_name: string;
        service_name: string;
        unit: string;
        avg: number | null;
        max: number | null;
        min: number | null;
        points: Array<{ checked_at: string; value: number; status: string }>;
      }>;
    }>(`/api/services/compare?service_ids=${serviceIds.join(',')}&hours=${hours}`),
};
