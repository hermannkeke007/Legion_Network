export type ServiceStatus = 'OK' | 'WARNING' | 'CRITICAL' | 'UNKNOWN' | 'PENDING';
export type HostStatus = 'UP' | 'DOWN' | 'UNREACHABLE' | 'PENDING';
export type CheckType = 'ping' | 'tcp' | 'http' | 'snmp' | 'ssl' | 'dns';

export interface Host {
  id: number;
  name: string;
  alias: string;
  address: string;
  host_group: string;
  os_type: string;
  snmp_community: string;
  snmp_version: '1' | '2c';
  snmp_port: number;
  ssh_credential_id?: number | null;
  ssh_credential_name?: string | null;
  is_simulated: number;
  enabled: number;
  check_interval: number;
  status: HostStatus;
  output: string;
  latency_ms: number | null;
  last_check: string | null;
  last_state_change: string | null;
  acknowledged: number;
  in_downtime: number;
  service_count?: number;
  ok_count?: number;
  warn_count?: number;
  crit_count?: number;
}

export interface Service {
  id: number;
  host_id: number;
  host_name: string;
  host_address: string;
  host_group?: string;
  os_type?: string;
  host_status?: HostStatus;
  name: string;
  check_type: CheckType;
  config: Record<string, unknown>;
  check_interval: number;
  retry_interval: number;
  max_check_attempts: number;
  current_attempt: number;
  state_type: 'SOFT' | 'HARD';
  warning_threshold: number | null;
  critical_threshold: number | null;
  unit: string;
  enabled: number;
  is_simulated: number;
  host_simulated?: number;
  sim_profile: 'healthy' | 'warning' | 'critical' | 'flapping';
  status: ServiceStatus;
  output: string;
  metric_value: number | null;
  perfdata?: Record<string, unknown>;
  last_check: string | null;
  next_check: string | null;
  last_state_change: string | null;
  acknowledged: number;
  in_downtime: number;
  comments?: CommentItem[];
  downtimes?: DowntimeItem[];
}

export interface OverviewData {
  poller: {
    running: boolean;
    started_at: string;
    last_cycle_at: string | null;
    total_checks_executed: number;
    active_downtimes: number;
    availability_24h: number;
  };
  hosts: {
    UP: number;
    DOWN: number;
    UNREACHABLE: number;
    PENDING: number;
    total: number;
  };
  services: {
    OK: number;
    WARNING: number;
    CRITICAL: number;
    UNKNOWN: number;
    PENDING: number;
    unhandled_critical: number;
    unhandled_warning: number;
    acknowledged: number;
    in_downtime: number;
    total: number;
  };
  host_groups: Array<{
    name: string;
    hosts: number;
    ok: number;
    warning: number;
    critical: number;
    unknown: number;
  }>;
  unhandled_problems: Service[];
  top_latency: Array<{
    service_id: number;
    label: string;
    value: number;
    status: ServiceStatus;
  }>;
  recent_incidents: Incident[];
}

export interface Incident {
  id: number;
  host_id: number;
  service_id: number | null;
  host_name: string;
  host_address?: string;
  host_group?: string;
  service_name: string | null;
  check_type?: string | null;
  severity: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'RESOLVED';
  summary: string;
  output: string;
  started_at: string;
  resolved_at: string | null;
  acknowledged_at: string | null;
  acknowledged_by: string | null;
  ack_comment: string | null;
}

export interface CommentItem {
  id: number;
  host_id: number;
  service_id: number | null;
  host_name?: string;
  service_name?: string | null;
  author: string;
  content: string;
  is_ack: number;
  created_at: string;
}

export interface DowntimeItem {
  id: number;
  host_id: number;
  service_id: number | null;
  host_name?: string;
  service_name?: string | null;
  author: string;
  reason: string;
  start_time: string;
  end_time: string;
  cancelled: number;
  is_active?: number;
  created_at: string;
}

export interface MetricsResponse {
  service_id: number;
  service_name: string;
  unit: string;
  warning_threshold: number | null;
  critical_threshold: number | null;
  points: Array<{
    checked_at: string;
    metric_value: number | null;
    status: ServiceStatus;
    duration_ms: number | null;
    output: string;
  }>;
}

export interface SnmpPreset {
  id: string;
  label: string;
  oid: string;
  unit: string;
  warning: number | null;
  critical: number | null;
  category: string;
}

export interface SlaReport {
  period_hours: number;
  sla_target: number;
  generated_at: string;
  summary: {
    global_availability_pct: number;
    compliant_services: number;
    total_services: number;
    total_incidents: number;
    avg_mttr_minutes: number;
  };
  hosts: Array<{
    host_id: number;
    host_name: string;
    host_group: string;
    address: string;
    service_count: number;
    availability_pct: number;
    downtime_minutes: number;
    incident_count: number;
    sla_compliant: boolean;
  }>;
  services: Array<{
    service_id: number;
    service_name: string;
    host_id: number;
    host_name: string;
    host_group: string;
    check_type: string;
    current_status: ServiceStatus;
    total_checks: number;
    ok_checks: number;
    warn_checks: number;
    crit_checks: number;
    unk_checks: number;
    availability_pct: number;
    ok_pct: number;
    downtime_minutes: number;
    incident_count: number;
    avg_metric: number | null;
    max_metric: number | null;
    unit: string;
    sla_compliant: boolean;
  }>;
}

export interface NotificationChannel {
  id: number;
  name: string;
  channel_type: 'discord' | 'slack' | 'teams' | 'webhook' | 'email' | 'telegram';
  enabled: number;
  config: Record<string, unknown>;
  notify_on_warning: number;
  notify_on_critical: number;
  notify_on_recovery: number;
  created_at: string;
}

export interface NotificationLog {
  id: number;
  channel_id: number | null;
  channel_name: string;
  channel_type: string;
  host_name: string;
  service_name: string;
  severity: string;
  message: string;
  success: number;
  error_detail: string;
  sent_at: string;
}

export interface HostTemplate {
  id: string;
  name: string;
  category: string;
  os_type: string;
  host_group: string;
  description: string;
  services: Array<{
    name: string;
    check_type: string;
    unit: string;
    warning_threshold?: number | null;
    critical_threshold?: number | null;
  }>;
}

export interface LocalSubnet {
  adapter: string;
  local_ip: string;
  cidr: string;
}

export interface DiscoveredDevice {
  address: string;
  suggested_name: string;
  hostname: string;
  latency_ms: number | null;
  ttl?: number | null;
  open_ports: number[];
  snmp_reachable: boolean;
  sys_name: string;
  sys_descr: string;
  os_type: string;
  confidence?: number;
  evidence?: string[];
  mac_address?: string;
  vendor?: string;
  ssh_banner?: string;
  http_server?: string;
  http_title?: string;
  host_group: string;
  suggested_template: string;
  already_monitored: boolean;
  existing_host_name: string | null;
}

export interface FingerprintResult {
  address: string;
  resolved_ip: string;
  reachable: boolean;
  latency_ms: number | null;
  suggested_name: string;
  hostname: string;
  open_ports: number[];
  snmp_reachable: boolean;
  sys_name: string;
  sys_descr: string;
  os_type: string;
  confidence: number;
  evidence: string[];
  ttl: number | null;
  mac_address: string;
  vendor: string;
  ssh_banner: string;
  http_server: string;
  http_title: string;
  suggested_template: string;
  host_group: string;
}

export interface SnmpInterfaceItem {
  if_index: string;
  name: string;
  alias: string;
  admin_status: string;
  oper_status: string;
  oper_code: number;
  speed_bps: number | null;
  speed_label: string;
  in_octets: number | null;
  oper_oid: string;
  in_octets_oid: string;
}

export interface SshCredential {
  id: number;
  name: string;
  username: string;
  port: number;
  device_mode: 'cisco' | 'linux';
  description: string;
  has_password: number;
  has_enable_password: number;
  created_at: string;
}

export interface AutomationPlaybook {
  id: string;
  name: string;
  device_mode: 'cisco' | 'linux';
  use_enable: boolean;
  description: string;
  commands: string;
}

export interface AutomationTargetResult {
  name: string;
  address: string;
  port?: number;
  credential_used?: string;
  success: boolean;
  duration_ms: number;
  output: string;
  error: string;
}

export interface AutomationRun {
  id: number;
  title: string;
  device_mode: 'cisco' | 'linux';
  commands: string;
  total_targets: number;
  success_count: number;
  failed_count: number;
  duration_ms: number;
  results: AutomationTargetResult[];
  executed_at: string;
}

export interface TopologyNode {
  id: number;
  node_key: string;
  kind: 'host' | 'custom';
  name: string;
  alias: string;
  address: string;
  host_group: string;
  os_type: string;
  status: HostStatus;
  effective_status: string;
  latency_ms: number | null;
  ssh_credential_id?: number | null;
  x: number;
  y: number;
  icon: 'router' | 'switch' | 'firewall' | 'server' | 'cloud' | 'wifi';
  ports?: string[];
  service_count: number;
  crit_count: number;
  warn_count: number;
}

export interface TopologyLink {
  id: number;
  source_key: string;
  target_key: string;
  source_port?: string;
  target_port?: string;
  label: string;
  bandwidth: string;
  status: string;
  latency_ms?: number | null;
  rx_mbps?: number | null;
  tx_mbps?: number | null;
  traffic_label?: string | null;
  traffic_service_id?: number | null;
  ping_service_id?: number | null;
}

export interface HostInventoryItem {
  host_id: number;
  name: string;
  address: string;
  host_group: string;
  os_type: string;
  status: string;
  latency_ms: number | null;
  vendor: string | null;
  model: string | null;
  os_version: string | null;
  serial_number: string | null;
  sys_name: string | null;
  sys_descr: string | null;
  sys_location: string | null;
  uptime_seconds: number | null;
  uptime_human: string | null;
  cpu_pct: number | null;
  mem_pct: number | null;
  interface_count: number | null;
  snmp_ok: number | null;
  error_detail: string | null;
  scanned_at: string | null;
}

export interface TopologyZone {
  id: number;
  label: string;
  color: 'sky' | 'emerald' | 'amber' | 'rose' | 'violet' | 'slate';
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TopologyData {
  nodes: TopologyNode[];
  links: TopologyLink[];
  zones?: TopologyZone[];
}

export interface ConfigBackup {
  id: number;
  host_id: number | null;
  host_name: string;
  address: string;
  config_text?: string;
  sha256: string;
  line_count: number;
  changed_from_prev: number;
  author: string;
  created_at: string;
}

export interface ConfigDiffResponse {
  left: { id: number; host_name: string; created_at: string; sha256: string };
  right: { id: number; host_name: string; created_at: string; sha256: string };
  added: number;
  removed: number;
  identical: boolean;
  rows: Array<{
    type: 'equal' | 'add' | 'del';
    left_no: number | null;
    right_no: number | null;
    text: string;
  }>;
}

export interface SyslogMessage {
  id: number;
  source_ip: string;
  host_name: string;
  facility: number;
  severity: number;
  severity_label: string;
  message: string;
  received_at: string;
}
