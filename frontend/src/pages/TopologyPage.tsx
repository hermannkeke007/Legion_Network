import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  BoxSelect,
  Cable,
  Cloud,
  Download,
  Image as ImageIcon,
  Link2,
  Minimize2,
  Monitor,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Router,
  Settings2,
  SquareDashed,
  Terminal,
  Trash2,
  Unlink,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { MetricsResponse, OverviewData, TopologyData, TopologyLink, TopologyNode, TopologyZone } from '../types';
import { MetricChart } from '../components/MetricChart';
import { SshPopupWindow, type SshPopupSession } from '../components/SshPopupWindow';
import { StatusBadge } from '../components/StatusBadge';

interface TopologyPageProps {
  overview?: OverviewData | null;
  onOpenSsh: (address: string, autoConnect?: boolean) => void;
  onRefreshGlobal: () => void;
}

const STATUS_COLOR: Record<string, string> = {
  UP: '#10b981',
  OK: '#10b981',
  WARNING: '#f59e0b',
  CRITICAL: '#ef4444',
  DOWN: '#ef4444',
  UNMANAGED: '#38bdf8',
  PENDING: '#64748b',
};

const ZONE_PALETTE: Record<
  TopologyZone['color'],
  { stroke: string; fill: string; text: string; name: string }
> = {
  sky: { stroke: '#0ea5e9', fill: '#0ea5e9', text: '#38bdf8', name: 'Bleu (Backbone / WAN)' },
  emerald: { stroke: '#10b981', fill: '#10b981', text: '#34d399', name: 'Vert (LAN / Production)' },
  amber: { stroke: '#f59e0b', fill: '#f59e0b', text: '#fbbf24', name: 'Orange (DMZ / Accès)' },
  rose: { stroke: '#f43f5e', fill: '#f43f5e', text: '#fb7185', name: 'Rouge (Critique / Sécurité)' },
  violet: { stroke: '#8b5cf6', fill: '#8b5cf6', text: '#a78bfa', name: 'Violet (Site Distant / VPN)' },
  slate: { stroke: '#64748b', fill: '#64748b', text: '#94a3b8', name: 'Gris (Lab / Autre)' },
};

const PORT_PRESETS: Array<{ label: string; ports: string[] }> = [
  {
    label: 'MikroTik 24G + 2 SFP',
    ports: [...Array.from({ length: 24 }, (_, i) => `Gig${i + 1}`), 'SFP1', 'SFP2'],
  },
  {
    label: 'Switch L2 (Gig0/0..2/0)',
    ports: ['Gig0/0', 'Gig0/1', 'Gig0/2', 'Gig0/3', 'Gig1/0', 'Gig2/0'],
  },
  {
    label: 'Routeur 4G (Gig0/0..0/3)',
    ports: ['Gig0/0', 'Gig0/1', 'Gig0/2', 'Gig0/3'],
  },
  {
    label: 'Serveur (eth0, eth1)',
    ports: ['eth0', 'eth1'],
  },
  {
    label: 'Cloud Internet (WAN)',
    ports: ['WAN1', 'WAN2', 'ISP-Fiber', 'ISP-Backup'],
  },
];

const CiscoDeviceSvg: React.FC<{ type: string; statusColor: string; isCustom?: boolean }> = ({
  type,
  statusColor,
  isCustom,
}) => {
  if (type === 'router') {
    // Classic Cisco 3D cylindrical router puck with 4 crossing arrows
    return (
      <g>
        {/* Soft status glow underneath */}
        <ellipse cx="0" cy="8" rx="31" ry="18" fill={statusColor} fillOpacity="0.2" />
        {/* Cylinder body */}
        <path
          d="M -26 -6 L -26 10 A 26 12 0 0 0 26 10 L 26 -6 Z"
          fill="#0c4a6e"
          stroke={statusColor}
          strokeWidth="1.8"
        />
        {/* Cylinder top face */}
        <ellipse
          cx="0"
          cy="-6"
          rx="26"
          ry="12"
          fill="#0284c7"
          stroke="#7dd3fc"
          strokeWidth="1.4"
        />
        {/* 4 iconic Cisco crossing arrows on top face */}
        <g stroke="#f8fafc" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" fill="none">
          {/* Top-left pointing inward */}
          <path d="M -14 -11 L -4 -7" />
          <path d="M -8 -6.5 L -4 -7 L -6.5 -10.5" />
          {/* Bottom-right pointing inward */}
          <path d="M 14 -1 L 4 -5" />
          <path d="M 8 -5.5 L 4 -5 L 6.5 -1.5" />
          {/* Top-right pointing outward */}
          <path d="M 4 -7.5 L 14 -11.5" />
          <path d="M 10 -12 L 14 -11.5 L 12.2 -8.2" />
          {/* Bottom-left pointing outward */}
          <path d="M -4 -4.5 L -14 -0.5" />
          <path d="M -10 0 L -14 -0.5 L -12.2 -3.8" />
        </g>
        {/* Status LED dot on front barrel */}
        <circle cx="0" cy="14" r="2.8" fill={statusColor} />
      </g>
    );
  }

  if (type === 'switch') {
    // Classic Cisco 3D flat L2/L3 switch box with opposing horizontal arrows
    return (
      <g>
        <rect x="-32" y="-15" width="64" height="32" rx="6" fill={statusColor} fillOpacity="0.16" />
        {/* Top isometric slab */}
        <polygon
          points="-22,-16 28,-16 22,-3 -28,-3"
          fill={isCustom ? '#0369a1' : '#0284c7'}
          stroke="#7dd3fc"
          strokeWidth="1.3"
          strokeDasharray={isCustom ? '4 2' : undefined}
        />
        {/* Front face */}
        <rect
          x="-28"
          y="-3"
          width="50"
          height="16"
          rx="1.5"
          fill="#0c4a6e"
          stroke={statusColor}
          strokeWidth="1.6"
        />
        {/* Right depth side */}
        <polygon
          points="22,-3 28,-16 28,0 22,13"
          fill="#082f49"
          stroke={statusColor}
          strokeWidth="1.3"
        />
        {/* 4 opposing Cisco switch arrows on top face */}
        <g stroke="#f8fafc" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none">
          <path d="M -14 -12 L 2 -12 M -1 -14 L 2 -12 L -1 -10" />
          <path d="M 16 -9.5 L 0 -9.5 M 3 -11.5 L 0 -9.5 L 3 -7.5" />
          <path d="M -18 -6.5 L -2 -6.5 M -5 -8.5 L -2 -6.5 L -5 -4.5" />
          <path d="M 12 -6.5 L 18 -6.5" />
        </g>
        {/* Front RJ45 port LEDs */}
        {[-21, -15, -9, -3, 3, 9].map((px) => (
          <rect key={px} x={px} y="3" width="3.5" height="4.5" rx="0.6" fill="#020617" stroke="#38bdf8" strokeWidth="0.6" />
        ))}
        <circle cx="17" cy="5.2" r="2.2" fill={statusColor} />
      </g>
    );
  }

  if (type === 'firewall') {
    // Classic Cisco brick firewall block
    return (
      <g>
        <rect x="-26" y="-18" width="52" height="34" rx="4" fill="#7f1d1d" stroke={statusColor} strokeWidth="1.8" />
        <g stroke="#fca5a5" strokeWidth="1" opacity="0.75">
          <line x1="-26" y1="-7" x2="26" y2="-7" />
          <line x1="-26" y1="4" x2="26" y2="4" />
          <line x1="-8" y1="-18" x2="-8" y2="-7" />
          <line x1="10" y1="-18" x2="10" y2="-7" />
          <line x1="0" y1="-7" x2="0" y2="4" />
          <line x1="-15" y1="-7" x2="-15" y2="4" />
          <line x1="15" y1="-7" x2="15" y2="4" />
          <line x1="-8" y1="4" x2="-8" y2="16" />
          <line x1="10" y1="4" x2="10" y2="16" />
        </g>
        <circle cx="19" cy="-12" r="2.6" fill={statusColor} />
      </g>
    );
  }

  if (type === 'cloud') {
    // Classic Cisco / EVE-NG fluffy Internet WAN Cloud
    return (
      <g>
        <ellipse cx="0" cy="4" rx="38" ry="20" fill={statusColor} fillOpacity="0.16" />
        <path
          d="M -22 14 H 23 C 31 14 35 8 34 2 C 34 -4 28 -8 22 -8 C 20 -17 11 -22 1 -20 C -6 -24 -17 -20 -19 -11 C -27 -11 -33 -5 -33 3 C -33 9 -28 14 -22 14 Z"
          fill="#0284c7"
          stroke="#7dd3fc"
          strokeWidth="1.8"
          strokeLinejoin="round"
        />
        <text
          y="2"
          textAnchor="middle"
          className="fill-white font-mono text-[9px] font-bold tracking-wider"
        >
          INTERNET
        </text>
      </g>
    );
  }

  if (type === 'wifi') {
    return (
      <g>
        <circle r="22" fill="#0f172a" stroke={statusColor} strokeWidth="2" strokeDasharray={isCustom ? '4 2' : undefined} />
        <foreignObject x="-11" y="-11" width="22" height="22" className="pointer-events-none">
          <div className="flex h-full w-full items-center justify-center" style={{ color: statusColor }}>
            <Wifi className="h-5 w-5" />
          </div>
        </foreignObject>
      </g>
    );
  }

  // Server rack chassis
  return (
    <g>
      <rect x="-20" y="-20" width="40" height="38" rx="4" fill="#0f172a" stroke={statusColor} strokeWidth="1.8" />
      <rect x="-15" y="-14" width="30" height="7" rx="1.5" fill="#1e293b" stroke="#334155" strokeWidth="0.8" />
      <rect x="-15" y="-3" width="30" height="7" rx="1.5" fill="#1e293b" stroke="#334155" strokeWidth="0.8" />
      <rect x="-15" y="8" width="30" height="6" rx="1.5" fill="#1e293b" stroke="#334155" strokeWidth="0.8" />
      <circle cx="10" cy="-10.5" r="1.8" fill={statusColor} />
      <circle cx="10" cy="0.5" r="1.8" fill="#38bdf8" />
      <circle cx="10" cy="11" r="1.8" fill="#64748b" />
    </g>
  );
};

export const TopologyPage: React.FC<TopologyPageProps> = ({ overview, onRefreshGlobal }) => {
  const [data, setData] = useState<TopologyData>({ nodes: [], links: [], zones: [] });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [showLatency, setShowLatency] = useState(true);
  const [showAddZone, setShowAddZone] = useState(false);
  const [zoneLabel, setZoneLabel] = useState('Backbone Core');
  const [zoneColor, setZoneColor] = useState<TopologyZone['color']>('sky');
  const [zoneDrag, setZoneDrag] = useState<{
    id: number;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    origW: number;
    origH: number;
  } | null>(null);
  const [exportMsg, setExportMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [linkSourceKey, setLinkSourceKey] = useState<string | null>(null);
  const [preselectedSourcePort, setPreselectedSourcePort] = useState<string>('');
  const [groupDrag, setGroupDrag] = useState<{
    startX: number;
    startY: number;
    startClientX: number;
    startClientY: number;
    moved: boolean;
    origins: Record<string, { x: number; y: number }>;
  } | null>(null);
  const [marquee, setMarquee] = useState<{
    x1: number;
    y1: number;
    x2: number;
    y2: number;
  } | null>(null);
  const [vb, setVb] = useState({ x: 0, y: 0, w: 1120, h: 620 });
  const [panDrag, setPanDrag] = useState<{
    startClientX: number;
    startClientY: number;
    startVbX: number;
    startVbY: number;
    scaleX: number;
    scaleY: number;
  } | null>(null);
  const [checkingId, setCheckingId] = useState<number | null>(null);
  const [syncingSnmpId, setSyncingSnmpId] = useState<number | null>(null);

  // NOC Wallboard fullscreen mode & live clock
  const [nocMode, setNocMode] = useState(false);
  const [nocClock, setNocClock] = useState(() => new Date().toLocaleTimeString('fr-FR'));

  // Link Click -> Throughput / Latency History Graph Modal
  const [selectedLinkId, setSelectedLinkId] = useState<number | null>(null);
  const [linkChartMode, setLinkChartMode] = useState<'traffic' | 'latency'>('traffic');
  const [linkChartHours, setLinkChartHours] = useState(6);
  const [linkMetrics, setLinkMetrics] = useState<MetricsResponse | null>(null);
  const [linkMetricsLoading, setLinkMetricsLoading] = useState(false);

  // Floating SSH Pop-up Windows (multi-router EVE-NG style!)
  const [sshPopups, setSshPopups] = useState<SshPopupSession[]>([]);
  const [topPopupKey, setTopPopupKey] = useState<string>('');

  const openSshPopup = (node: TopologyNode) => {
    if (node.kind !== 'host') return;
    const key = `${node.id}-${node.address}`;
    setSshPopups((prev) => {
      if (prev.some((p) => p.key === key)) return prev;
      return [
        ...prev,
        {
          key,
          hostId: node.id,
          name: node.name,
          address: node.address,
          sshCredentialId: node.ssh_credential_id,
          offsetIdx: prev.length,
        },
      ];
    });
    setTopPopupKey(key);
  };

  // Port-to-Port Connection Modal state
  const [pendingLink, setPendingLink] = useState<{
    sourceKey: string;
    targetKey: string;
    sourcePort: string;
    targetPort: string;
    bandwidth: string;
    customLabel: string;
  } | null>(null);

  // Edit ports inline state
  const [editingPorts, setEditingPorts] = useState(false);
  const [portsDraft, setPortsDraft] = useState('');

  // Add Unmanaged Device (Switch L2 / Cloud / Wi-Fi) form state
  const [showAddCustom, setShowAddCustom] = useState(false);
  const [customName, setCustomName] = useState('Switch-L2-01');
  const [customSubtitle, setCustomSubtitle] = useState('Switch L2 non supervisé');
  const [customPortsText, setCustomPortsText] = useState('Gig0/0, Gig0/1, Gig0/2, Gig0/3, Gig1/0, Gig2/0');
  const [customIcon, setCustomIcon] = useState<'switch' | 'router' | 'cloud' | 'wifi' | 'firewall' | 'server'>('switch');

  const svgRef = useRef<SVGSVGElement | null>(null);
  const interactingRef = useRef(false);

  useEffect(() => {
    interactingRef.current = Boolean(groupDrag || zoneDrag || marquee || panDrag);
  }, [groupDrag, zoneDrag, marquee, panDrag]);

  const load = async () => {
    const res = await api.getTopology();
    setData(res);
  };

  useEffect(() => {
    load();
    const timer = setInterval(() => {
      if (!interactingRef.current) {
        load().catch(() => {});
      }
    }, 2000);
    return () => clearInterval(timer);
  }, []);

  // Mouse-wheel zoom centered on cursor (non-passive so the page doesn't scroll)
  const hasNodes = data.nodes.length > 0;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || !hasNodes) return;

    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const ctm = svg.getScreenCTM();
      let px = 560;
      let py = 310;
      if (ctm) {
        const pt = svg.createSVGPoint();
        pt.x = e.clientX;
        pt.y = e.clientY;
        const t = pt.matrixTransform(ctm.inverse());
        px = t.x;
        py = t.y;
      }
      const factor = e.deltaY < 0 ? 0.9 : 1.1;
      setVb((prev) => {
        const newW = Math.max(1120 / 3.5, Math.min(1120 / 0.45, prev.w * factor));
        const newH = (newW / 1120) * 620;
        const rx = (px - prev.x) / prev.w;
        const ry = (py - prev.y) / prev.h;
        return {
          x: px - rx * newW,
          y: py - ry * newH,
          w: newW,
          h: newH,
        };
      });
    };

    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [hasNodes]);

  const zoomBy = (factor: number) => {
    setVb((prev) => {
      const cx = prev.x + prev.w / 2;
      const cy = prev.y + prev.h / 2;
      const newW = Math.max(1120 / 3.5, Math.min(1120 / 0.45, prev.w * factor));
      const newH = (newW / 1120) * 620;
      return { x: cx - newW / 2, y: cy - newH / 2, w: newW, h: newH };
    });
  };
  const resetZoom = () => setVb({ x: 0, y: 0, w: 1120, h: 620 });
  const zoomPct = Math.round((1120 / vb.w) * 100);

  useEffect(() => {
    if (!nocMode) return;
    const t = setInterval(() => setNocClock(new Date().toLocaleTimeString('fr-FR')), 1000);
    return () => clearInterval(t);
  }, [nocMode]);

  const toggleNocMode = () => {
    setNocMode((prev) => {
      const next = !prev;
      try {
        if (next && document.documentElement.requestFullscreen && !document.fullscreenElement) {
          document.documentElement.requestFullscreen().catch(() => {});
        } else if (!next && document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      } catch {
        // ignore in pywebview
      }
      return next;
    });
  };

  const selectedLink = selectedLinkId ? data.links.find((l) => l.id === selectedLinkId) || null : null;

  useEffect(() => {
    if (!selectedLink) {
      setLinkMetrics(null);
      return;
    }
    const targetSid =
      linkChartMode === 'traffic'
        ? selectedLink.traffic_service_id || selectedLink.ping_service_id
        : selectedLink.ping_service_id || selectedLink.traffic_service_id;
    if (!targetSid) {
      setLinkMetrics(null);
      return;
    }
    setLinkMetricsLoading(true);
    api
      .getServiceMetrics(targetSid, linkChartHours)
      .then(setLinkMetrics)
      .catch(() => setLinkMetrics(null))
      .finally(() => setLinkMetricsLoading(false));
  }, [selectedLink?.id, selectedLink?.traffic_service_id, selectedLink?.ping_service_id, linkChartMode, linkChartHours]);

  // Keyboard shortcuts: Ctrl+A selects all devices, Escape clears selection / exits NOC mode
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || document.activeElement?.closest('.xterm')) {
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setSelectedKeys(data.nodes.map((n) => n.node_key));
      } else if (e.key === 'Escape') {
        if (selectedLinkId) {
          setSelectedLinkId(null);
          return;
        }
        if (nocMode) {
          setNocMode(false);
          if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
          return;
        }
        setSelectedKeys([]);
        setSelectedKey(null);
        setInspectorOpen(false);
        setLinkMode(false);
        setLinkSourceKey(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [data.nodes, nocMode, selectedLinkId]);

  const nodeMap = new Map<string, TopologyNode>();
  data.nodes.forEach((n) => nodeMap.set(n.node_key, n));
  const selectedNode = selectedKey ? nodeMap.get(selectedKey) || null : null;
  const selectedSet = new Set(selectedKeys);

  const monitoredCount = data.nodes.filter((n) => n.kind === 'host').length;
  const unmanagedCount = data.nodes.filter((n) => n.kind === 'custom').length;

  // Helper: find which link occupies a given port on a given node
  const getLinkForPort = (nodeKey: string, portName: string): TopologyLink | undefined => {
    const pLow = portName.toLowerCase();
    return data.links.find((l) => {
      if (l.source_key === nodeKey && l.source_port?.toLowerCase() === pLow) return true;
      if (l.target_key === nodeKey && l.target_port?.toLowerCase() === pLow) return true;
      // Legacy fallback when source_port/target_port wasn't set
      if (
        !l.source_port &&
        !l.target_port &&
        (l.source_key === nodeKey || l.target_key === nodeKey) &&
        l.label.toLowerCase().includes(pLow)
      ) {
        return true;
      }
      return false;
    });
  };

  const firstFreePort = (node: TopologyNode | undefined): string => {
    if (!node?.ports?.length) return '';
    const free = node.ports.find((p) => !getLinkForPort(node.node_key, p));
    return free || node.ports[0];
  };

  const getSvgCoords = (e: React.MouseEvent) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const ctm = svg.getScreenCTM();
    if (ctm) {
      const pt = svg.createSVGPoint();
      pt.x = e.clientX;
      pt.y = e.clientY;
      const transformed = pt.matrixTransform(ctm.inverse());
      return { x: transformed.x, y: transformed.y };
    }
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 1120,
      y: ((e.clientY - rect.top) / rect.height) * 620,
    };
  };

  const handleNodeMouseDown = (e: React.MouseEvent, node: TopologyNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    if (linkMode) {
      if (linkSourceKey === null) {
        setLinkSourceKey(node.node_key);
      } else if (linkSourceKey !== node.node_key) {
        const srcNode = nodeMap.get(linkSourceKey);
        const sp = preselectedSourcePort || firstFreePort(srcNode);
        const tp = firstFreePort(node);
        const isSfp = sp.toUpperCase().includes('SFP') || tp.toUpperCase().includes('SFP');
        setPendingLink({
          sourceKey: linkSourceKey,
          targetKey: node.node_key,
          sourcePort: sp,
          targetPort: tp,
          bandwidth: isSfp ? '10 Gbps SFP' : '1 Gbps',
          customLabel: '',
        });
        setLinkMode(false);
        setLinkSourceKey(null);
        setPreselectedSourcePort('');
      }
      return;
    }

    setSelectedKey(node.node_key);
    setEditingPorts(false);

    // Ctrl / Shift + click toggles node in multi-selection
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      setSelectedKeys((prev) =>
        prev.includes(node.node_key)
          ? prev.filter((k) => k !== node.node_key)
          : [...prev, node.node_key]
      );
      return;
    }

    // If dragging an already multi-selected node, move the whole selected group together!
    const activeGroup = selectedSet.has(node.node_key) ? selectedKeys : [node.node_key];
    if (!selectedSet.has(node.node_key)) {
      setSelectedKeys([node.node_key]);
    }

    const pt = getSvgCoords(e);
    const origins: Record<string, { x: number; y: number }> = {};
    activeGroup.forEach((k) => {
      const n = nodeMap.get(k);
      if (n) origins[k] = { x: n.x, y: n.y };
    });
    setGroupDrag({
      startX: pt.x,
      startY: pt.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      origins,
    });
  };

  const handleSvgMouseDown = (e: React.MouseEvent) => {
    // Middle-click or Alt + Left-click pans the map
    if (e.button === 1 || (e.button === 0 && e.altKey)) {
      e.preventDefault();
      const svg = svgRef.current;
      if (svg) {
        const rect = svg.getBoundingClientRect();
        setPanDrag({
          startClientX: e.clientX,
          startClientY: e.clientY,
          startVbX: vb.x,
          startVbY: vb.y,
          scaleX: vb.w / Math.max(rect.width, 1),
          scaleY: vb.h / Math.max(rect.height, 1),
        });
      }
      return;
    }
    if (e.button !== 0 || linkMode) return;
    const pt = getSvgCoords(e);
    setMarquee({ x1: pt.x, y1: pt.y, x2: pt.x, y2: pt.y });
    if (!e.ctrlKey && !e.shiftKey) {
      setSelectedKey(null);
      setSelectedKeys([]);
      setInspectorOpen(false);
    }
  };

  const handleSvgMouseMove = (e: React.MouseEvent) => {
    if (zoneDrag) {
      const pt = getSvgCoords(e);
      const dx = pt.x - zoneDrag.startX;
      const dy = pt.y - zoneDrag.startY;
      setData((prev) => ({
        ...prev,
        zones: (prev.zones || []).map((z) => {
          if (z.id !== zoneDrag.id) return z;
          if (zoneDrag.mode === 'move') {
            return {
              ...z,
              x: Math.round(Math.max(10, Math.min(1110 - z.width, zoneDrag.origX + dx)) * 10) / 10,
              y: Math.round(Math.max(10, Math.min(610 - z.height, zoneDrag.origY + dy)) * 10) / 10,
            };
          }
          return {
            ...z,
            width: Math.round(Math.max(140, Math.min(1080, zoneDrag.origW + dx)) * 10) / 10,
            height: Math.round(Math.max(90, Math.min(580, zoneDrag.origH + dy)) * 10) / 10,
          };
        }),
      }));
      return;
    }
    if (panDrag) {
      const dx = (e.clientX - panDrag.startClientX) * panDrag.scaleX;
      const dy = (e.clientY - panDrag.startClientY) * panDrag.scaleY;
      setVb((prev) => ({
        ...prev,
        x: panDrag.startVbX - dx,
        y: panDrag.startVbY - dy,
      }));
      return;
    }
    if (groupDrag) {
      // Require an intentional >6px pointer movement before dragging so single/double clicks NEVER nudge a router!
      if (!groupDrag.moved) {
        const distPx = Math.hypot(
          e.clientX - groupDrag.startClientX,
          e.clientY - groupDrag.startClientY
        );
        if (distPx < 6) return;
        setGroupDrag((prev) => (prev ? { ...prev, moved: true } : null));
      }

      const pt = getSvgCoords(e);
      let dx = pt.x - groupDrag.startX;
      let dy = pt.y - groupDrag.startY;

      // Clamp group delta so every node in the selection stays inside the visible canvas!
      const originList = Object.values(groupDrag.origins);
      if (originList.length > 0) {
        const minX = Math.min(...originList.map((o) => o.x));
        const maxX = Math.max(...originList.map((o) => o.x));
        const minY = Math.min(...originList.map((o) => o.y));
        const maxY = Math.max(...originList.map((o) => o.y));
        dx = Math.max(80 - minX, Math.min(1040 - maxX, dx));
        dy = Math.max(55 - minY, Math.min(545 - maxY, dy));
      }

      setData((prev) => ({
        ...prev,
        nodes: prev.nodes.map((n) => {
          const orig = groupDrag.origins[n.node_key];
          if (!orig) return n;
          return {
            ...n,
            x: Math.round((orig.x + dx) * 10) / 10,
            y: Math.round((orig.y + dy) * 10) / 10,
          };
        }),
      }));
      return;
    }

    if (marquee) {
      const pt = getSvgCoords(e);
      setMarquee((prev) => (prev ? { ...prev, x2: pt.x, y2: pt.y } : null));
    }
  };

  const handleSvgMouseUp = () => {
    if (zoneDrag) {
      const z = (data.zones || []).find((item) => item.id === zoneDrag.id);
      setZoneDrag(null);
      if (z) {
        api
          .updateTopologyZone(z.id, { x: z.x, y: z.y, width: z.width, height: z.height })
          .catch(() => {});
      }
      return;
    }
    if (panDrag) {
      setPanDrag(null);
      return;
    }
    if (groupDrag) {
      const didMove = groupDrag.moved;
      const movedKeys = Object.keys(groupDrag.origins);
      setGroupDrag(null);
      if (!didMove) return;
      Promise.all(
        movedKeys.map((k) => {
          const node = nodeMap.get(k);
          if (!node) return Promise.resolve();
          if (node.kind === 'host') {
            return api.saveTopologyNode(node.id, node.x, node.y, node.icon).catch(() => {});
          }
          return api.updateCustomTopologyNode(node.id, { x: node.x, y: node.y }).catch(() => {});
        })
      );
      return;
    }

    if (marquee) {
      const minX = Math.min(marquee.x1, marquee.x2);
      const maxX = Math.max(marquee.x1, marquee.x2);
      const minY = Math.min(marquee.y1, marquee.y2);
      const maxY = Math.max(marquee.y1, marquee.y2);
      setMarquee(null);
      if (maxX - minX > 8 || maxY - minY > 8) {
        const inside = data.nodes
          .filter((n) => n.x >= minX && n.x <= maxX && n.y >= minY && n.y <= maxY)
          .map((n) => n.node_key);
        setSelectedKeys(inside);
        if (inside.length === 1) setSelectedKey(inside[0]);
      }
    }
  };

  const handleCreateZone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!zoneLabel.trim()) return;
    const count = (data.zones || []).length;
    await api.createTopologyZone({
      label: zoneLabel.trim(),
      color: zoneColor,
      x: 60 + (count % 3) * 140,
      y: 45 + (count % 3) * 70,
      width: 340,
      height: 220,
    });
    setShowAddZone(false);
    setZoneLabel('Zone Réseau');
    await load();
  };

  const buildStandaloneSvg = (): string | null => {
    const svg = svgRef.current;
    if (!svg) return null;
    const isLight = document.documentElement.classList.contains('light');
    const clone = svg.cloneNode(true) as SVGSVGElement;
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
    clone.setAttribute('viewBox', '0 0 1120 620');
    clone.setAttribute('width', '1120');
    clone.setAttribute('height', '620');
    clone.removeAttribute('class');

    const styleEl = document.createElementNS('http://www.w3.org/2000/svg', 'style');
    styleEl.textContent = isLight
      ? `
        text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .font-mono { font-family: Consolas, ui-monospace, monospace; }
        .font-bold { font-weight: 700; }
        .fill-slate-900 { fill: #ffffff; }
        .stroke-slate-700 { stroke: #cbd5e1; }
        .stroke-slate-800 { stroke: #e2e8f0; }
        .fill-slate-100 { fill: #0f172a; }
        .fill-slate-400 { fill: #475569; }
        .fill-sky-400 { fill: #0284c7; }
        .fill-white { fill: #ffffff; }
      `
      : `
        text { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
        .font-mono { font-family: Consolas, ui-monospace, monospace; }
        .font-bold { font-weight: 700; }
        .fill-slate-900 { fill: #0f172a; }
        .stroke-slate-700 { stroke: #334155; }
        .stroke-slate-800 { stroke: #1e293b; }
        .fill-slate-100 { fill: #f1f5f9; }
        .fill-slate-400 { fill: #94a3b8; }
        .fill-sky-400 { fill: #38bdf8; }
        .fill-white { fill: #ffffff; }
      `;
    clone.insertBefore(styleEl, clone.firstChild);

    const bgRect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    bgRect.setAttribute('x', '0');
    bgRect.setAttribute('y', '0');
    bgRect.setAttribute('width', '1120');
    bgRect.setAttribute('height', '620');
    bgRect.setAttribute('fill', isLight ? '#f8fafc' : '#020617');
    clone.insertBefore(bgRect, styleEl.nextSibling);

    return new XMLSerializer().serializeToString(clone);
  };

  const handleExportSvg = async () => {
    setExportMsg(null);
    const svgStr = buildStandaloneSvg();
    if (!svgStr) return;
    const filename = `legion_network-topologie.svg`;
    const bridge = (
      window as unknown as {
        pywebview?: {
          api?: {
            save_text_file?: (
              name: string,
              content: string
            ) => Promise<{ saved?: boolean; path?: string; error?: string }>;
          };
        };
      }
    ).pywebview;

    if (bridge?.api?.save_text_file) {
      const res = await bridge.api.save_text_file(filename, svgStr);
      if (res?.saved) setExportMsg({ ok: true, text: `Carte SVG enregistrée : ${res.path}` });
      else if (res?.error) setExportMsg({ ok: false, text: res.error });
    } else {
      const blob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setExportMsg({ ok: true, text: `Carte SVG téléchargée (${filename})` });
    }
  };

  const handleExportPng = async () => {
    setExportMsg(null);
    const svgStr = buildStandaloneSvg();
    if (!svgStr) return;
    const filename = `legion_network-topologie.png`;
    try {
      const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = new window.Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Impossible de convertir la carte en PNG'));
        img.src = svgUrl;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 2240;
      canvas.height = 1240;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D indisponible');
      ctx.scale(2, 2);
      ctx.drawImage(img, 0, 0, 1120, 620);
      URL.revokeObjectURL(svgUrl);

      const dataUrl = canvas.toDataURL('image/png');
      const b64 = dataUrl.split(',')[1] || '';

      const bridge = (
        window as unknown as {
          pywebview?: {
            api?: {
              save_binary_file?: (
                name: string,
                base64Data: string
              ) => Promise<{ saved?: boolean; path?: string; error?: string }>;
            };
          };
        }
      ).pywebview;

      if (bridge?.api?.save_binary_file) {
        const res = await bridge.api.save_binary_file(filename, b64);
        if (res?.saved) setExportMsg({ ok: true, text: `Carte PNG HD enregistrée : ${res.path}` });
        else if (res?.error) setExportMsg({ ok: false, text: res.error });
      } else {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setExportMsg({ ok: true, text: `Carte PNG HD téléchargée (${filename})` });
      }
    } catch (err) {
      setExportMsg({
        ok: false,
        text: err instanceof Error ? err.message : "Échec de l'export PNG",
      });
    }
  };

  const handleCreateCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!customName.trim()) return;
    const ports = customPortsText
      .split(/[,;\n]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    await api.createCustomTopologyNode({
      name: customName.trim(),
      subtitle: customSubtitle.trim() || 'Non supervisé (L2)',
      icon: customIcon,
      ports,
      x: 560,
      y: 300,
    });
    setShowAddCustom(false);
    setCustomName(`Switch-L2-0${unmanagedCount + 2}`);
    await load();
  };

  const [cdpScanning, setCdpScanning] = useState(false);
  const [cdpResult, setCdpResult] = useState('');
  const [editBwDraft, setEditBwDraft] = useState('');
  const [savingBw, setSavingBw] = useState(false);

  useEffect(() => {
    const lnk = data.links.find((l) => l.id === selectedLinkId);
    setEditBwDraft(lnk?.bandwidth || '');
  }, [selectedLinkId]);

  const handleUpdateLinkBandwidth = async (linkId: number, nextBw: string) => {
    setSavingBw(true);
    try {
      await api.updateTopologyLink(linkId, { bandwidth: nextBw.trim() });
      setEditBwDraft(nextBw.trim());
      await load();
    } finally {
      setSavingBw(false);
    }
  };

  const handleAutoDiscoverCdpLldp = async () => {
    setCdpScanning(true);
    setCdpResult('');
    try {
      const res = await api.autoDiscoverTopologyLinks({ community: 'public' });
      setCdpResult(
        `CDP/LLDP terminé : ${res.links_created} lien(s) ajouté(s) (${res.links_discovered} détecté(s) sur ${res.snmp_responsive}/${res.scanned_hosts} hôte(s) SNMP).`
      );
      await load();
    } catch (err) {
      setCdpResult(`Erreur découverte CDP/LLDP : ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setCdpScanning(false);
    }
  };

  const handleAddInternetCloud = async () => {
    const cloudCount = data.nodes.filter((n) => n.kind === 'custom' && n.icon === 'cloud').length;
    await api.createCustomTopologyNode({
      name: cloudCount === 0 ? 'Internet' : `Internet-ISP${cloudCount + 1}`,
      subtitle: 'Cloud WAN / FAI',
      icon: 'cloud',
      ports: ['WAN1', 'WAN2', 'ISP-Fiber', 'ISP-Backup'],
      x: 560 + (cloudCount % 3) * 140,
      y: 78,
    });
    await load();
  };

  const handleConfirmPendingLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pendingLink) return;
    await api.createTopologyLink({
      source_key: pendingLink.sourceKey,
      target_key: pendingLink.targetKey,
      source_port: pendingLink.sourcePort,
      target_port: pendingLink.targetPort,
      label: pendingLink.customLabel,
      bandwidth: pendingLink.bandwidth,
    });
    setPendingLink(null);
    await load();
  };

  const handleSaveNodePorts = async () => {
    if (!selectedNode) return;
    const list = portsDraft
      .split(/[,;\n]+/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (selectedNode.kind === 'host') {
      await api.saveTopologyNode(selectedNode.id, selectedNode.x, selectedNode.y, selectedNode.icon, list);
    } else {
      await api.updateCustomTopologyNode(selectedNode.id, { ports: list });
    }
    setEditingPorts(false);
    await load();
  };

  const connectedLinks = selectedNode
    ? data.links.filter(
        (l) => l.source_key === selectedNode.node_key || l.target_key === selectedNode.node_key
      )
    : [];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-white">Carte Topologique Interactive</h1>
          <p className="text-xs text-slate-400">
            {monitoredCount} équipement(s) supervisé(s)
            {unmanagedCount > 0 ? ` • ${unmanagedCount} non supervisé(s) (L2)` : ''} — déplace les nœuds et relie les ports physiques
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={handleAutoDiscoverCdpLldp}
            disabled={cdpScanning}
            title="Interroge les tables CDP/LLDP via SNMP pour tracer automatiquement les câbles entre tes équipements"
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 font-semibold text-indigo-200 hover:bg-indigo-500/25 disabled:opacity-50"
          >
            <Link2 className="h-3.5 w-3.5" />
            {cdpScanning ? 'Scan CDP/LLDP...' : 'CDP / LLDP Auto'}
          </button>

          <button
            onClick={handleAddInternetCloud}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3 py-1.5 font-semibold text-white hover:bg-sky-500"
          >
            <Cloud className="h-3.5 w-3.5" /> + Cloud Internet
          </button>

          <button
            onClick={() => setShowAddCustom((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            <Plus className="h-3.5 w-3.5" /> Switch L2 / Non supervisé
          </button>

          <button
            onClick={() => {
              setLinkMode((v) => !v);
              setLinkSourceKey(null);
              setPreselectedSourcePort('');
            }}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              linkMode
                ? 'bg-sky-600 text-white'
                : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            {linkMode
              ? linkSourceKey
                ? 'Cliquez sur la cible...'
                : 'Cliquez sur la source...'
              : 'Relier 2 équipements'}
          </button>

          <button
            onClick={() => {
              if (selectedKeys.length === data.nodes.length && data.nodes.length > 0) {
                setSelectedKeys([]);
                setSelectedKey(null);
              } else {
                setSelectedKeys(data.nodes.map((n) => n.node_key));
              }
            }}
            title="Tout sélectionner (Ctrl+A) pour déplacer toute la topologie d'un coup"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              selectedKeys.length > 1
                ? 'border border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <BoxSelect className="h-3.5 w-3.5" />
            {selectedKeys.length > 1
              ? `${selectedKeys.length} sélectionnés`
              : 'Tout sélectionner'}
          </button>

          <button
            onClick={() => setShowAddZone((v) => !v)}
            title="Ajouter une zone colorée (Backbone, DMZ, LAN, Site Distant...)"
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              showAddZone
                ? 'border border-violet-500/50 bg-violet-500/20 text-violet-300'
                : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            <SquareDashed className="h-3.5 w-3.5" /> + Zone
          </button>

          <button
            onClick={() => setShowLatency((v) => !v)}
            title="Afficher / masquer la latence en direct sur les liens (Weathermap)"
            className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-medium transition ${
              showLatency
                ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border border-slate-700 bg-slate-900 text-slate-400 hover:bg-slate-800'
            }`}
          >
            <Activity className="h-3.5 w-3.5" /> Latence
          </button>

          <button
            onClick={handleExportPng}
            disabled={data.nodes.length === 0}
            title="Exporter la carte réseau en image PNG Haute Définition"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-medium text-slate-200 hover:border-sky-500/50 hover:text-sky-300 disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" /> PNG
          </button>

          <button
            onClick={handleExportSvg}
            disabled={data.nodes.length === 0}
            title="Exporter la carte réseau en vecteur SVG"
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-medium text-slate-200 hover:border-emerald-500/50 hover:text-emerald-300 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" /> SVG
          </button>

          <button
            onClick={toggleNocMode}
            title="Afficher la carte en plein écran (Mur d'Écran NOC / TV)"
            className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 font-semibold text-indigo-300 hover:bg-indigo-500/25"
          >
            <Monitor className="h-3.5 w-3.5" /> Mode NOC
          </button>

          <button
            onClick={() => setInspectorOpen((v) => !v)}
            title={inspectorOpen ? "Masquer l'inspecteur (agrandir la carte)" : "Afficher l'inspecteur & ports"}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
              inspectorOpen
                ? 'border border-sky-500/40 bg-sky-500/15 text-sky-300'
                : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
            }`}
          >
            {inspectorOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" />
            )}
            {selectedNode && !inspectorOpen ? `Inspecteur (${selectedNode.name})` : 'Inspecteur'}
          </button>
        </div>
      </div>

      {exportMsg && (
        <div
          className={`flex items-center justify-between rounded-lg border px-3.5 py-2 text-xs ${
            exportMsg.ok
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/35 bg-rose-500/10 text-rose-300'
          }`}
        >
          <span>{exportMsg.text}</span>
          <button type="button" onClick={() => setExportMsg(null)} className="ml-3 opacity-70 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Add Zone Bar */}
      {showAddZone && (
        <form
          onSubmit={handleCreateZone}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-violet-500/35 bg-slate-900/90 p-3.5 text-xs"
        >
          <div>
            <label className="mb-1 block text-slate-400">Nom de la zone *</label>
            <input
              required
              value={zoneLabel}
              onChange={(e) => setZoneLabel(e.target.value)}
              placeholder="ex: Backbone, DMZ, Site Distant..."
              className="w-52 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-violet-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Couleur</label>
            <select
              value={zoneColor}
              onChange={(e) => setZoneColor(e.target.value as TopologyZone['color'])}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            >
              {(Object.keys(ZONE_PALETTE) as Array<TopologyZone['color']>).map((c) => (
                <option key={c} value={c}>
                  {ZONE_PALETTE[c].name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            className="rounded-lg bg-violet-600 px-3.5 py-1.5 font-semibold text-white hover:bg-violet-500"
          >
            Ajouter la zone
          </button>
          <button
            type="button"
            onClick={() => setShowAddZone(false)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
          >
            Annuler
          </button>
        </form>
      )}

      {/* Add Unmanaged L2 Device Bar */}
      {cdpResult && (
        <div className="flex items-center justify-between rounded-lg border border-indigo-500/30 bg-indigo-500/10 px-3.5 py-2 text-xs text-indigo-200">
          <span>{cdpResult}</span>
          <button onClick={() => setCdpResult('')} className="ml-3 text-indigo-300 hover:text-white">
            ✕
          </button>
        </div>
      )}

      {showAddCustom && (
        <form
          onSubmit={handleCreateCustom}
          className="flex flex-wrap items-end gap-3 rounded-xl border border-emerald-500/35 bg-slate-900/90 p-3.5 text-xs"
        >
          <div>
            <label className="mb-1 block text-slate-400">Nom de l'équipement *</label>
            <input
              required
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="ex: Switch-L2-Access"
              className="w-40 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="mb-1 block text-slate-400">Type / Icône</label>
            <select
              value={customIcon}
              onChange={(e) => setCustomIcon(e.target.value as typeof customIcon)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100"
            >
              <option value="switch">Switch L2 (non managé)</option>
              <option value="wifi">Borne Wi-Fi / AP</option>
              <option value="cloud">Nuage Internet / WAN</option>
              <option value="router">Routeur non supervisé</option>
              <option value="firewall">Pare-feu non supervisé</option>
              <option value="server">Serveur / Poste non supervisé</option>
            </select>
          </div>
          <div className="min-w-[150px] flex-1">
            <label className="mb-1 block text-slate-400">Note / Description</label>
            <input
              value={customSubtitle}
              onChange={(e) => setCustomSubtitle(e.target.value)}
              placeholder="ex: Switch L2 non supervisé"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-100 outline-none focus:border-emerald-500"
            />
          </div>
          <div className="min-w-[230px] flex-1">
            <label className="mb-1 block text-slate-400">Ports (séparés par virgule)</label>
            <input
              value={customPortsText}
              onChange={(e) => setCustomPortsText(e.target.value)}
              placeholder="Gig0/0, Gig0/1, Gig0/2, Gig0/3, Gig1/0, Gig2/0"
              className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 font-mono text-[11px] text-sky-300 outline-none focus:border-emerald-500"
            />
          </div>
          <button
            type="submit"
            className="rounded-lg bg-emerald-600 px-3.5 py-1.5 font-semibold text-white hover:bg-emerald-500"
          >
            Ajouter
          </button>
          <button
            type="button"
            onClick={() => setShowAddCustom(false)}
            className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
          >
            Annuler
          </button>
        </form>
      )}

      {linkMode && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-sky-500/40 bg-sky-500/10 px-4 py-2.5 text-xs">
          <span className="font-semibold text-sky-300">
            {linkSourceKey
              ? `Source : ${nodeMap.get(linkSourceKey)?.name}${
                  preselectedSourcePort ? ` (${preselectedSourcePort})` : ''
                } → Clique maintenant sur l’équipement de destination pour choisir les ports`
              : 'Mode Câblage actif : clique sur le premier équipement (source), puis sur la destination'}
          </span>
          <button
            onClick={() => {
              setLinkMode(false);
              setLinkSourceKey(null);
              setPreselectedSourcePort('');
            }}
            className="rounded border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
          >
            Annuler
          </button>
        </div>
      )}

      <div
        className={
          nocMode
            ? 'fixed inset-0 z-50 flex flex-col bg-slate-950'
            : 'relative overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80'
        }
      >
        {/* NOC Wallboard Top Bar (only in fullscreen NOC mode) */}
        {nocMode && (
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-5 py-2.5 text-xs">
            <div className="flex items-center gap-3">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-emerald-400 shadow-[0_0_8px_#34d399]" />
              <span className="text-sm font-extrabold tracking-wide text-white">
                LEGION_NETWORK <span className="text-sky-400">• MUR NOC LIVE</span>
              </span>
              <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-mono font-bold text-emerald-400">
                {overview?.hosts?.UP ?? monitoredCount} UP
              </span>
              <span
                className={`rounded px-2 py-0.5 font-mono font-bold ${
                  (overview?.hosts?.DOWN ?? 0) > 0
                    ? 'bg-rose-500/20 text-rose-400'
                    : 'bg-slate-800 text-slate-400'
                }`}
              >
                {overview?.hosts?.DOWN ?? 0} DOWN
              </span>
              {(overview?.services?.CRITICAL ?? 0) > 0 && (
                <span className="rounded bg-rose-500/20 px-2 py-0.5 font-mono font-bold text-rose-400">
                  {overview?.services?.CRITICAL} CRIT
                </span>
              )}
              {(overview?.services?.WARNING ?? 0) > 0 && (
                <span className="rounded bg-amber-500/20 px-2 py-0.5 font-mono font-bold text-amber-400">
                  {overview?.services?.WARNING} WARN
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-sm font-bold text-sky-300">{nocClock}</span>
              <button
                type="button"
                onClick={() => setShowLatency((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium ${
                  showLatency
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                <Activity className="h-3.5 w-3.5" /> Débit/Latence
              </button>
              <button
                type="button"
                onClick={toggleNocMode}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1 font-semibold text-slate-200 hover:bg-slate-800 hover:text-white"
              >
                <Minimize2 className="h-3.5 w-3.5" /> Quitter (Échap)
              </button>
            </div>
          </div>
        )}

        {/* Interactive Canvas — fixed stable full width so opening/closing the Inspector NEVER deforms the topology! */}
        <div className={nocMode ? 'relative min-h-0 flex-1 w-full' : 'relative w-full'}>
          {data.nodes.length === 0 ? (
            <div className="flex h-[540px] flex-col items-center justify-center text-center text-xs text-slate-400">
              <Router className="mb-2 h-8 w-8 text-slate-600" />
              <p className="font-semibold text-slate-200">Aucun équipement sur la carte</p>
              <p className="mt-1">Ajoute des hôtes supervisés ou un Switch L2 non supervisé pour dessiner ta topologie.</p>
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox={`${vb.x} ${vb.y} ${vb.w} ${vb.h}`}
              preserveAspectRatio="xMidYMid meet"
              className={`${nocMode ? 'h-full' : 'h-[640px]'} w-full select-none bg-slate-950 ${panDrag ? 'cursor-grabbing' : ''}`}
              onContextMenu={(e) => e.preventDefault()}
              onMouseDown={handleSvgMouseDown}
              onMouseMove={handleSvgMouseMove}
              onMouseUp={handleSvgMouseUp}
              onMouseLeave={handleSvgMouseUp}
            >
              <defs>
                <pattern id="topo-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path
                    d="M 32 0 L 0 0 0 32"
                    fill="none"
                    className="stroke-slate-800"
                    strokeWidth="0.8"
                    opacity="0.7"
                  />
                </pattern>
              </defs>
              <rect x="-1500" y="-1000" width="4200" height="2800" fill="url(#topo-grid)" />

              {/* 0. Network Zones (drawn underneath links & nodes, draggable & resizable!) */}
              {(data.zones || []).map((z) => {
                const pal = ZONE_PALETTE[z.color] || ZONE_PALETTE.sky;
                const badgeW = Math.max(76, z.label.length * 6.5 + 28);
                return (
                  <g key={`zone-${z.id}`}>
                    <rect
                      x={z.x}
                      y={z.y}
                      width={z.width}
                      height={z.height}
                      rx="12"
                      fill={pal.fill}
                      fillOpacity="0.08"
                      stroke={pal.stroke}
                      strokeWidth="1.5"
                      strokeDasharray="7 4"
                      strokeOpacity="0.7"
                      className="pointer-events-none"
                    />
                    {/* Draggable Zone Header Pill */}
                    <g
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const pt = getSvgCoords(e);
                        setZoneDrag({
                          id: z.id,
                          mode: 'move',
                          startX: pt.x,
                          startY: pt.y,
                          origX: z.x,
                          origY: z.y,
                          origW: z.width,
                          origH: z.height,
                        });
                      }}
                      className="cursor-move"
                    >
                      <rect
                        x={z.x + 10}
                        y={z.y - 11}
                        width={badgeW}
                        height={21}
                        rx="6"
                        className="fill-slate-900"
                        stroke={pal.stroke}
                        strokeWidth="1.2"
                      />
                      <text
                        x={z.x + 18}
                        y={z.y + 3}
                        fill={pal.text}
                        className="font-mono text-[10px] font-bold uppercase tracking-wide"
                      >
                        {z.label.slice(0, 26)}
                      </text>
                    </g>
                    {/* Delete Zone button (top-right corner) */}
                    <g
                      onClick={async (e) => {
                        e.stopPropagation();
                        await api.deleteTopologyZone(z.id);
                        await load();
                      }}
                      onMouseDown={(e) => e.stopPropagation()}
                      className="cursor-pointer opacity-75 hover:opacity-100"
                    >
                      <title>Supprimer la zone « {z.label} »</title>
                      <circle
                        cx={z.x + z.width - 12}
                        cy={z.y + 12}
                        r="8"
                        className="fill-slate-900"
                        stroke={pal.stroke}
                        strokeWidth="1"
                      />
                      <text
                        x={z.x + z.width - 12}
                        y={z.y + 15.5}
                        textAnchor="middle"
                        fill={pal.text}
                        className="text-[11px] font-bold"
                      >
                        ×
                      </text>
                    </g>
                    {/* Resize Handle (bottom-right corner) */}
                    <g
                      onMouseDown={(e) => {
                        if (e.button !== 0) return;
                        e.stopPropagation();
                        const pt = getSvgCoords(e);
                        setZoneDrag({
                          id: z.id,
                          mode: 'resize',
                          startX: pt.x,
                          startY: pt.y,
                          origX: z.x,
                          origY: z.y,
                          origW: z.width,
                          origH: z.height,
                        });
                      }}
                      className="cursor-nwse-resize"
                    >
                      <title>Glisser pour redimensionner la zone</title>
                      <rect
                        x={z.x + z.width - 16}
                        y={z.y + z.height - 16}
                        width={16}
                        height={16}
                        fill="transparent"
                      />
                      <path
                        d={`M ${z.x + z.width - 11} ${z.y + z.height - 4} L ${z.x + z.width - 4} ${z.y + z.height - 11} M ${z.x + z.width - 7} ${z.y + z.height - 4} L ${z.x + z.width - 4} ${z.y + z.height - 7}`}
                        stroke={pal.stroke}
                        strokeWidth="1.4"
                        strokeLinecap="round"
                      />
                    </g>
                  </g>
                );
              })}

              {/* 1. Link Wires (drawn underneath nodes) */}
              {(() => {
                const pairTotals = new Map<string, number>();
                const pairSeen = new Map<string, number>();
                data.links.forEach((l) => {
                  const pk = [l.source_key, l.target_key].sort().join('|');
                  pairTotals.set(pk, (pairTotals.get(pk) || 0) + 1);
                });

                const computedLinks = data.links
                  .map((lnk) => {
                    const s = nodeMap.get(lnk.source_key);
                    const t = nodeMap.get(lnk.target_key);
                    if (!s || !t) return null;

                    const pk = [lnk.source_key, lnk.target_key].sort().join('|');
                    const totalOnPair = pairTotals.get(pk) || 1;
                    const idxOnPair = pairSeen.get(pk) || 0;
                    pairSeen.set(pk, idxOnPair + 1);

                    const dx = t.x - s.x;
                    const dy = t.y - s.y;
                    const dist = Math.hypot(dx, dy) || 1;
                    const ux = dx / dist;
                    const uy = dy / dist;
                    const px = -uy;
                    const py = ux;
                    const offset = totalOnPair > 1 ? (idxOnPair - (totalOnPair - 1) / 2) * 18 : 0;

                    const sx = s.x + px * offset;
                    const sy = s.y + py * offset;
                    const tx = t.x + px * offset;
                    const ty = t.y + py * offset;

                    let srcPort = (lnk.source_port || '').trim();
                    let dstPort = (lnk.target_port || '').trim();
                    if (!srcPort && !dstPort && lnk.label) {
                      if (lnk.label.includes('↔')) {
                        const parts = lnk.label.split('↔');
                        srcPort = (parts[0] || '').trim();
                        dstPort = (parts[1] || '').trim();
                      } else if (lnk.label.includes('<->')) {
                        const parts = lnk.label.split('<->');
                        srcPort = (parts[0] || '').trim();
                        dstPort = (parts[1] || '').trim();
                      } else {
                        srcPort = lnk.label.trim();
                      }
                    }

                    // Direction-aware clearance so port badges clear the bottom name plate (y=+24..+58)!
                    const clearanceForDir = (vx: number, vy: number): number => {
                      if (vy > 0.25) {
                        // Exiting downward through the name plate: push past y=+68
                        const byY = 72 / Math.max(vy, 0.35);
                        const byX = Math.abs(vx) > 0.1 ? 82 / Math.abs(vx) : 999;
                        return Math.min(Math.min(byY, byX), dist * 0.36);
                      }
                      if (vy < -0.3) {
                        return Math.min(46, dist * 0.3);
                      }
                      return Math.min(58, dist * 0.3);
                    };

                    const srcDist = clearanceForDir(ux, uy);
                    const dstDist = clearanceForDir(-ux, -uy);

                    return {
                      lnk,
                      color: STATUS_COLOR[lnk.status] || '#64748b',
                      sx,
                      sy,
                      tx,
                      ty,
                      dist,
                      srcPort,
                      dstPort,
                      spx: sx + ux * srcDist,
                      spy: sy + uy * srcDist,
                      tpx: tx - ux * dstDist,
                      tpy: ty - uy * dstDist,
                      mx: (sx + tx) / 2,
                      my: (sy + ty) / 2,
                    };
                  })
                  .filter((x): x is NonNullable<typeof x> => x !== null);

                const renderPortPill = (
                  x: number,
                  y: number,
                  text: string,
                  color: string,
                  keySuffix: string
                ) => {
                  if (!text) return null;
                  const short = text.slice(0, 10);
                  const w = Math.max(38, short.length * 6.2 + 12);
                  const isSfp = short.toUpperCase().includes('SFP');
                  return (
                    <g key={keySuffix} transform={`translate(${x}, ${y})`} className="pointer-events-none">
                      <rect
                        x={-w / 2}
                        y="-9"
                        width={w}
                        height="17"
                        rx="4"
                        className="fill-slate-900"
                        stroke={isSfp ? '#f59e0b' : color}
                        strokeWidth="1.25"
                      />
                      <text
                        y="3"
                        textAnchor="middle"
                        className={
                          isSfp
                            ? 'fill-amber-400 font-mono text-[9px] font-bold'
                            : 'fill-slate-100 font-mono text-[9px] font-bold'
                        }
                      >
                        {short}
                      </text>
                    </g>
                  );
                };

                return (
                  <>
                    {/* Layer 1: Link cables (clickable to open live throughput/latency graph!) */}
                    {computedLinks.map((c) => (
                      <g
                        key={`wire-${c.lnk.id}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          setLinkChartMode(c.lnk.traffic_service_id ? 'traffic' : 'latency');
                          setSelectedLinkId(c.lnk.id);
                        }}
                        onMouseDown={(e) => e.stopPropagation()}
                        className="cursor-pointer"
                      >
                        <title>
                          {`${c.lnk.label || 'Lien'}${c.lnk.traffic_label ? ` • ${c.lnk.traffic_label}` : ''}${c.lnk.latency_ms != null ? ` • ${c.lnk.latency_ms} ms` : ''} — Cliquer pour voir la courbe`}
                        </title>
                        <line
                          x1={c.sx}
                          y1={c.sy}
                          x2={c.tx}
                          y2={c.ty}
                          stroke="transparent"
                          strokeWidth="14"
                        />
                        <line
                          x1={c.sx}
                          y1={c.sy}
                          x2={c.tx}
                          y2={c.ty}
                          stroke={c.color}
                          strokeWidth={selectedLinkId === c.lnk.id ? '4.2' : '2.8'}
                          strokeOpacity="0.92"
                          strokeDasharray={
                            c.lnk.status === 'DOWN'
                              ? '6 4'
                              : c.lnk.status === 'UNMANAGED'
                              ? '4 4'
                              : undefined
                          }
                        />
                      </g>
                    ))}

                    {/* Layer 2: Device Nodes */}
                    {data.nodes.map((node) => {
                      const color = STATUS_COLOR[node.effective_status] || '#64748b';
                      const isSelected =
                        selectedKey === node.node_key ||
                        selectedSet.has(node.node_key) ||
                        linkSourceKey === node.node_key;
                      const isCustom = node.kind === 'custom';
                      return (
                        <g
                          key={node.node_key}
                          transform={`translate(${node.x}, ${node.y})`}
                          onMouseDown={(e) => handleNodeMouseDown(e, node)}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            setGroupDrag(null);
                            setSelectedKey(node.node_key);
                            setSelectedKeys([node.node_key]);
                            setEditingPorts(false);
                            setInspectorOpen(true);
                          }}
                          onDoubleClick={(e) => {
                            e.stopPropagation();
                            setGroupDrag(null);
                            if (node.kind === 'host') {
                              openSshPopup(node);
                            }
                          }}
                          onClick={(e) => e.stopPropagation()}
                          className="cursor-grab active:cursor-grabbing"
                        >
                          <title>
                            {node.kind === 'host'
                              ? `${node.name} (${node.address}) — Clic droit = Inspecteur · Double-clic = SSH`
                              : `${node.name} (Non supervisé L2) — Clic droit = Inspecteur`}
                          </title>
                          {isSelected && (
                            <circle
                              r="36"
                              fill={color}
                              fillOpacity="0.18"
                              stroke="#38bdf8"
                              strokeWidth="1.5"
                              strokeDasharray="4 3"
                            />
                          )}
                          <CiscoDeviceSvg
                            type={node.icon}
                            statusColor={color}
                            isCustom={isCustom}
                          />
                          <rect
                            x="-68"
                            y="24"
                            width="136"
                            height="32"
                            rx="6"
                            className="fill-slate-900 stroke-slate-700"
                            fillOpacity="0.95"
                            stroke={isSelected ? '#0284c7' : isCustom ? '#0284c7' : undefined}
                            strokeWidth={isSelected ? '1.5' : '1'}
                          />
                          <text
                            y="37"
                            textAnchor="middle"
                            className="fill-slate-100 text-[11px] font-bold"
                          >
                            {node.name.slice(0, 19)}
                          </text>
                          <text
                            y="50"
                            textAnchor="middle"
                            className={
                              isCustom
                                ? 'fill-sky-400 font-mono text-[9px]'
                                : 'fill-slate-400 font-mono text-[9.5px]'
                            }
                          >
                            {node.address.slice(0, 22)}
                          </text>
                        </g>
                      );
                    })}

                    {/* Layer 3 (TOP): Weathermap Throughput / Latency pills + Port Badges (ports always on top) */}
                    {computedLinks.map((c) => {
                      const latVal = showLatency ? c.lnk.latency_ms : null;
                      const latText =
                        latVal != null
                          ? `${latVal < 10 ? latVal.toFixed(1) : Math.round(latVal)} ms`
                          : '';
                      const bwText = (c.lnk.bandwidth || '').slice(0, 11);
                      const subText =
                        bwText && latText ? `${bwText} · ${latText}` : latText || bwText;
                      const hasTraffic =
                        showLatency &&
                        (c.lnk.rx_mbps != null || c.lnk.tx_mbps != null || Boolean(c.lnk.traffic_label));

                      const fmtCompact = (mbps: number | null | undefined): string => {
                        const v = mbps ?? 0;
                        if (v >= 1000) return `${(v / 1000).toFixed(2)} Gbps`;
                        if (v >= 1) return `${v.toFixed(2)} Mbps`;
                        const k = v * 1000;
                        if (k >= 1) return `${k.toFixed(1)} kbps`;
                        return `${Math.round(k * 1000)} bps`;
                      };

                      const rxLine = hasTraffic ? `↓ ${fmtCompact(c.lnk.rx_mbps)}` : '';
                      const txLine = hasTraffic ? `↑ ${fmtCompact(c.lnk.tx_mbps)}` : '';
                      const pillW = hasTraffic
                        ? Math.max(86, Math.max(rxLine.length, txLine.length) * 5.7 + 16)
                        : Math.max(58, subText.length * 5.4 + 14);
                      const pillH = hasTraffic ? (latText ? 38 : 28) : 18;

                      // On horizontal links, float the traffic pill above the wire with a tiny pointer tick so it NEVER hides Gig0/0 / Gig1/0!
                      const isHorizontal = Math.abs(c.tx - c.sx) / Math.max(c.dist, 1) > 0.65;
                      const pillX = c.mx;
                      const pillY = hasTraffic && isHorizontal ? c.my - 27 : c.my;

                      const latColor =
                        c.lnk.status === 'DOWN'
                          ? '#fb7185'
                          : latVal == null
                          ? '#94a3b8'
                          : latVal > 500
                          ? '#fbbf24'
                          : latVal > 120
                          ? '#38bdf8'
                          : '#4ade80';
                      return (
                        <g key={`lbls-${c.lnk.id}`}>
                          {(hasTraffic || subText) && c.dist > 115 && (
                            <g className="pointer-events-none">
                              {hasTraffic && isHorizontal && (
                                <line
                                  x1={pillX}
                                  y1={pillY + pillH / 2}
                                  x2={c.mx}
                                  y2={c.my}
                                  stroke="#10b981"
                                  strokeOpacity="0.55"
                                  strokeWidth="1"
                                  strokeDasharray="2 2"
                                />
                              )}
                              <g transform={`translate(${pillX}, ${pillY})`}>
                                {hasTraffic ? (
                                  <>
                                    <rect
                                      x={-pillW / 2}
                                      y={-pillH / 2}
                                      width={pillW}
                                      height={pillH}
                                      rx="6"
                                      fill="#0b1220"
                                      fillOpacity="0.96"
                                      stroke="#10b981"
                                      strokeOpacity="0.7"
                                      strokeWidth="1"
                                    />
                                    <text
                                      y={latText ? '-7.5' : '-2.5'}
                                      textAnchor="middle"
                                      fill="#4ade80"
                                      className="font-mono text-[9.2px] font-bold"
                                    >
                                      {rxLine}
                                    </text>
                                    <text
                                      y={latText ? '3.5' : '8.5'}
                                      textAnchor="middle"
                                      fill="#38bdf8"
                                      className="font-mono text-[9.2px] font-bold"
                                    >
                                      {txLine}
                                    </text>
                                    {latText && (
                                      <text
                                        y="14"
                                        textAnchor="middle"
                                        fill={latColor}
                                        className="font-mono text-[7.8px] font-semibold"
                                      >
                                        {latText}
                                      </text>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <rect
                                      x={-pillW / 2}
                                      y="-9"
                                      width={pillW}
                                      height="18"
                                      rx="5"
                                      fill="#0b1220"
                                      fillOpacity="0.94"
                                      stroke="#334155"
                                      strokeWidth="1"
                                    />
                                    <text
                                      y="3.2"
                                      textAnchor="middle"
                                      fill={latText ? latColor : '#cbd5e1'}
                                      className="font-mono text-[8.8px] font-bold"
                                    >
                                      {subText}
                                    </text>
                                  </>
                                )}
                              </g>
                            </g>
                          )}
                          {renderPortPill(c.spx, c.spy, c.srcPort, c.color, `sp-${c.lnk.id}`)}
                          {renderPortPill(c.tpx, c.tpy, c.dstPort, c.color, `tp-${c.lnk.id}`)}
                        </g>
                      );
                    })}
                    {/* Layer 4: GNS3/EVE-NG Marquee Selection Rectangle */}
                    {marquee && (
                      <rect
                        x={Math.min(marquee.x1, marquee.x2)}
                        y={Math.min(marquee.y1, marquee.y2)}
                        width={Math.abs(marquee.x2 - marquee.x1)}
                        height={Math.abs(marquee.y2 - marquee.y1)}
                        fill="#38bdf8"
                        fillOpacity="0.14"
                        stroke="#38bdf8"
                        strokeWidth="1.5"
                        strokeDasharray="5 3"
                        className="pointer-events-none"
                      />
                    )}
                  </>
                );
              })()}
            </svg>
          )}
          {/* Compact floating legend when Inspector is hidden */}
          {!inspectorOpen && data.nodes.length > 0 && (
            <div className="pointer-events-none absolute bottom-3 left-3 flex flex-wrap items-center gap-3 rounded-lg border border-slate-800 bg-slate-900/85 px-3 py-1.5 text-[10px] text-slate-400 backdrop-blur-sm">
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-emerald-500" /> UP
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-amber-400" /> WARNING / SFP
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full bg-rose-500" /> DOWN
              </span>
              <span className="flex items-center gap-1.5">
                <span className="h-2 w-2 rounded-full border border-dashed border-sky-400" /> L2 / Cloud
              </span>
              <span className="hidden text-slate-500 sm:inline">
                • Clic droit = Inspecteur · Double-clic = SSH · Ctrl+Molette = Zoom
              </span>
            </div>
          )}

          {/* Compact Zoom Controls */}
          {data.nodes.length > 0 && (
            <div
              className={`absolute bottom-3 z-10 flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900/90 p-1 text-[11px] text-slate-300 shadow-lg backdrop-blur-sm ${
                inspectorOpen ? 'right-[332px]' : 'right-3'
              }`}
            >
              <button
                type="button"
                title="Dézoomer (Ctrl + molette vers le bas)"
                onClick={() => zoomBy(1.15)}
                className="rounded px-2 py-0.5 font-bold hover:bg-slate-800 hover:text-white"
              >
                −
              </button>
              <button
                type="button"
                title="Réinitialiser le zoom (100%)"
                onClick={resetZoom}
                className="min-w-[44px] rounded px-1.5 py-0.5 font-mono text-[10px] text-sky-300 hover:bg-slate-800"
              >
                {zoomPct}%
              </button>
              <button
                type="button"
                title="Zoomer (Ctrl + molette vers le haut)"
                onClick={() => zoomBy(0.85)}
                className="rounded px-2 py-0.5 font-bold hover:bg-slate-800 hover:text-white"
              >
                +
              </button>
            </div>
          )}
        </div>

        {/* Floating Overlay Inspector (never resizes or deforms the SVG map underneath!) */}
        {inspectorOpen && (
          <div
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 top-3 z-20 w-[310px] max-w-[calc(100%-24px)] overflow-y-auto rounded-xl border border-slate-700/80 bg-slate-900/95 p-4 text-xs shadow-2xl backdrop-blur-md"
          >
            <div className="mb-3 flex items-center justify-between border-b border-slate-800 pb-2">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                Inspecteur & Ports
              </span>
              <button
                type="button"
                title="Fermer l'inspecteur (agrandir la carte)"
                onClick={() => setInspectorOpen(false)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {selectedNode ? (
            <div className="space-y-3.5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-bold text-white">{selectedNode.name}</h3>
                  {selectedNode.kind === 'custom' ? (
                    <span className="rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                      L2 / PASSIF
                    </span>
                  ) : (
                    <StatusBadge status={selectedNode.effective_status} compact />
                  )}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-400">
                  {selectedNode.address}
                </div>
              </div>

              {/* Icon selector */}
              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Icône sur la carte</label>
                <select
                  value={selectedNode.icon}
                  onChange={async (e) => {
                    const ic = e.target.value as TopologyNode['icon'];
                    if (selectedNode.kind === 'host') {
                      await api.saveTopologyNode(selectedNode.id, selectedNode.x, selectedNode.y, ic);
                    } else {
                      await api.updateCustomTopologyNode(selectedNode.id, { icon: ic });
                    }
                    await load();
                  }}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-200"
                >
                  <option value="router">Routeur</option>
                  <option value="switch">Switch L2 / L3</option>
                  <option value="firewall">Pare-feu</option>
                  <option value="wifi">Borne Wi-Fi / AP</option>
                  <option value="server">Serveur</option>
                  <option value="cloud">WAN / Cloud</option>
                </select>
              </div>

              {/* Quick actions */}
              {selectedNode.kind === 'host' ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => openSshPopup(selectedNode)}
                      className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-500"
                    >
                      <Terminal className="h-3.5 w-3.5" /> SSH Pop-up
                    </button>
                    <button
                      disabled={checkingId === selectedNode.id}
                      onClick={async () => {
                        setCheckingId(selectedNode.id);
                        try {
                          await api.forceHostCheck(selectedNode.id);
                          await load();
                          onRefreshGlobal();
                        } finally {
                          setCheckingId(null);
                        }
                      }}
                      className="inline-flex items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 font-medium text-slate-200 hover:bg-slate-700"
                    >
                      <Play className="h-3.5 w-3.5" /> Check
                    </button>
                  </div>
                  <button
                    type="button"
                    disabled={syncingSnmpId === selectedNode.id}
                    onClick={async () => {
                      setSyncingSnmpId(selectedNode.id);
                      setExportMsg(null);
                      try {
                        const res = await api.syncHostSnmpTraffic(selectedNode.id);
                        setExportMsg({
                          ok: true,
                          text: `Débit SNMP activé sur ${res.host_name} : ${res.created_count} interface(s) ajoutée(s) (${res.interfaces_found} trouvées). Le débit Rx/Tx apparaîtra sur les liens d'ici ~20s.`,
                        });
                        await load();
                        onRefreshGlobal();
                      } catch (err) {
                        setExportMsg({
                          ok: false,
                          text:
                            err instanceof Error
                              ? err.message
                              : "Impossible d'interroger SNMP sur cet équipement",
                        });
                      } finally {
                        setSyncingSnmpId(null);
                      }
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 py-1.5 text-[11px] font-semibold text-sky-300 hover:bg-sky-500/20 disabled:opacity-50"
                  >
                    <Activity className="h-3.5 w-3.5" />
                    {syncingSnmpId === selectedNode.id
                      ? 'Scan SNMP en cours...'
                      : 'Activer débit réel SNMP (Rx/Tx)'}
                  </button>
                  {selectedNode.ssh_credential_id ? (
                    <button
                      type="button"
                      onClick={async () => {
                        if (!confirm(`Supprimer le mot de passe SSH enregistré pour "${selectedNode.name}" ?`)) return;
                        await api.deleteHostSshCredentials(selectedNode.id);
                        await load();
                        onRefreshGlobal();
                      }}
                      className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 py-1.5 text-[11px] font-medium text-rose-400 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3 w-3" /> Supprimer le MDP SSH
                    </button>
                  ) : null}
                </div>
              ) : (
                <button
                  onClick={async () => {
                    if (!confirm(`Retirer "${selectedNode.name}" de la carte ?`)) return;
                    await api.deleteCustomTopologyNode(selectedNode.id);
                    setSelectedKey(null);
                    await load();
                  }}
                  className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 py-1.5 font-semibold text-rose-400 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Supprimer de la carte
                </button>
              )}

              {/* Physical Ports Panel (for ALL devices: MikroTik 24G+2SFP, Switch L2, Routers...) */}
              <div className="border-t border-slate-800 pt-3">
                <div className="mb-2 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-300">
                    Ports physiques ({selectedNode.ports?.length ?? 0})
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPorts((v) => !v);
                      setPortsDraft((selectedNode.ports || []).join(', '));
                    }}
                    className="inline-flex items-center gap-1 text-[10px] text-sky-400 hover:text-sky-300"
                  >
                    <Settings2 className="h-3 w-3" /> {editingPorts ? 'Fermer' : 'Modifier'}
                  </button>
                </div>

                {editingPorts && (
                  <div className="mb-2.5 space-y-2 rounded-lg border border-slate-700 bg-slate-950 p-2">
                    <div className="flex flex-wrap gap-1">
                      {PORT_PRESETS.map((pr) => (
                        <button
                          key={pr.label}
                          type="button"
                          onClick={() => setPortsDraft(pr.ports.join(', '))}
                          className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-sky-300 hover:border-sky-500"
                        >
                          {pr.label}
                        </button>
                      ))}
                    </div>
                    <textarea
                      rows={3}
                      value={portsDraft}
                      onChange={(e) => setPortsDraft(e.target.value)}
                      className="w-full rounded border border-slate-700 bg-slate-900 p-1.5 font-mono text-[10px] text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={handleSaveNodePorts}
                      className="w-full rounded bg-sky-600 py-1 text-[11px] font-semibold text-white hover:bg-sky-500"
                    >
                      Enregistrer les ports
                    </button>
                  </div>
                )}

                <div className="grid max-h-48 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
                  {(selectedNode.ports || []).map((portName) => {
                    const matchingLink = getLinkForPort(selectedNode.node_key, portName);
                    const peerKey = matchingLink
                      ? matchingLink.source_key === selectedNode.node_key
                        ? matchingLink.target_key
                        : matchingLink.source_key
                      : null;
                    const peer = peerKey ? nodeMap.get(peerKey) : null;
                    const isSfp = portName.toUpperCase().includes('SFP');
                    return (
                      <button
                        key={portName}
                        type="button"
                        onClick={() => {
                          setLinkMode(true);
                          setLinkSourceKey(selectedNode.node_key);
                          setPreselectedSourcePort(portName);
                        }}
                        title={
                          peer
                            ? `Connecté à ${peer.name} — cliquer pour recâbler`
                            : `Cliquer pour câbler depuis ${portName}`
                        }
                        className={`rounded-lg border px-2 py-1.5 text-left transition ${
                          matchingLink
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : isSfp
                            ? 'border-amber-500/35 bg-amber-500/5 text-amber-300 hover:border-amber-400'
                            : 'border-slate-800 bg-slate-950/70 text-slate-300 hover:border-sky-500/50'
                        }`}
                      >
                        <div className="flex items-center justify-between font-mono text-[10.5px] font-bold">
                          <span>{portName}</span>
                          <span
                            className={`h-2 w-2 rounded-full ${
                              matchingLink
                                ? 'bg-emerald-400'
                                : isSfp
                                ? 'bg-amber-400/60'
                                : 'bg-slate-600'
                            }`}
                          />
                        </div>
                        <div className="mt-0.5 truncate text-[9.5px] text-slate-400">
                          {peer ? `→ ${peer.name}` : isSfp ? 'Fibre SFP' : 'Libre'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Connected links */}
              <div className="border-t border-slate-800 pt-3">
                <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-300">
                  <Unlink className="h-3.5 w-3.5 text-sky-400" />
                  Liens connectés ({connectedLinks.length})
                </div>
                {connectedLinks.length === 0 ? (
                  <p className="text-[11px] text-slate-500">
                    Clique sur un port ci-dessus ou sur « Relier 2 équipements ».
                  </p>
                ) : (
                  <div className="space-y-1.5">
                    {connectedLinks.map((lnk) => {
                      const peerKey =
                        lnk.source_key === selectedNode.node_key ? lnk.target_key : lnk.source_key;
                      const peer = nodeMap.get(peerKey);
                      return (
                        <div
                          key={lnk.id}
                          className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5"
                        >
                          <div
                            className="min-w-0 flex-1 cursor-pointer"
                            onClick={() => {
                              setSelectedLinkId(lnk.id);
                              setEditBwDraft(lnk.bandwidth || '');
                            }}
                            title="Cliquer pour voir l'historique ou changer la bande passante"
                          >
                            <div className="truncate font-semibold text-slate-200 hover:text-sky-300">
                              ↔ {peer?.name || peerKey}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-400">
                              {lnk.label || `${lnk.source_port || ''} ↔ ${lnk.target_port || ''}`}{' '}
                              {lnk.bandwidth ? `• ${lnk.bandwidth}` : ''}
                            </div>
                            {(lnk.traffic_label || lnk.latency_ms != null) && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-2 font-mono text-[10px]">
                                {lnk.traffic_label && (
                                  <span className="font-semibold text-emerald-400">
                                    {lnk.traffic_label}
                                  </span>
                                )}
                                {lnk.latency_ms != null && (
                                  <span className="text-sky-400">{lnk.latency_ms} ms</span>
                                )}
                              </div>
                            )}
                          </div>
                          <button
                            onClick={async () => {
                              await api.deleteTopologyLink(lnk.id);
                              await load();
                            }}
                            className="p-1 text-rose-400 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex h-full flex-col justify-center space-y-3 text-slate-400">
              <p className="font-semibold text-slate-200">Inspecteur Topologie & Ports</p>
              <p>
                Clique sur un équipement (ex. <strong>Mikrotik</strong> ou un <strong>Switch L2</strong>) pour voir ses ports physiques et câbler port par port.
              </p>
              <div className="space-y-1.5 border-t border-slate-800 pt-3 text-[11px]">
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> UP / Nominal
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-amber-400" /> Alerte WARNING / SFP
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full bg-rose-500" /> CRITICAL / DOWN
                </div>
                <div className="flex items-center gap-2">
                  <span className="h-2.5 w-2.5 rounded-full border border-dashed border-sky-400" /> L2 / Non supervisé
                </div>
              </div>
            </div>
          )}
          </div>
        )}
      </div>

      {/* Floating Draggable SSH Pop-up Windows (multi-router EVE-NG style) */}
      {sshPopups.map((sess, idx) => (
        <SshPopupWindow
          key={sess.key}
          session={sess}
          zIndex={topPopupKey === sess.key ? 60 : 50 + idx}
          onFocus={() => setTopPopupKey(sess.key)}
          onClose={() => setSshPopups((prev) => prev.filter((p) => p.key !== sess.key))}
          onCredentialSaved={() => {
            load();
            onRefreshGlobal();
          }}
        />
      ))}

      {/* Port-to-Port Connection Picker Modal */}
      {pendingLink && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <form
            onSubmit={handleConfirmPendingLink}
            className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-5 text-xs shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-sm font-bold text-white">
                <Cable className="h-4 w-4 text-sky-400" />
                Choisir les ports de connexion
              </div>
              <button
                type="button"
                onClick={() => setPendingLink(null)}
                className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {(() => {
              const src = nodeMap.get(pendingLink.sourceKey);
              const dst = nodeMap.get(pendingLink.targetKey);
              const srcPorts = src?.ports || [];
              const dstPorts = dst?.ports || [];
              return (
                <>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block font-semibold text-sky-300">
                        Port sur {src?.name}
                      </label>
                      <select
                        value={pendingLink.sourcePort}
                        onChange={(e) => {
                          const sp = e.target.value;
                          const sfp =
                            sp.toUpperCase().includes('SFP') ||
                            pendingLink.targetPort.toUpperCase().includes('SFP');
                          setPendingLink({
                            ...pendingLink,
                            sourcePort: sp,
                            bandwidth: sfp ? '10 Gbps SFP' : '1 Gbps',
                          });
                        }}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-sky-500"
                      >
                        <option value="">(Aucun port précis)</option>
                        {srcPorts.map((p) => {
                          const used = Boolean(src && getLinkForPort(src.node_key, p));
                          return (
                            <option key={p} value={p}>
                              {p} {used ? '(occupé)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>

                    <div>
                      <label className="mb-1 block font-semibold text-emerald-300">
                        Port sur {dst?.name}
                      </label>
                      <select
                        value={pendingLink.targetPort}
                        onChange={(e) => {
                          const tp = e.target.value;
                          const sfp =
                            pendingLink.sourcePort.toUpperCase().includes('SFP') ||
                            tp.toUpperCase().includes('SFP');
                          setPendingLink({
                            ...pendingLink,
                            targetPort: tp,
                            bandwidth: sfp ? '10 Gbps SFP' : '1 Gbps',
                          });
                        }}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100 outline-none focus:border-emerald-500"
                      >
                        <option value="">(Aucun port précis)</option>
                        {dstPorts.map((p) => {
                          const used = Boolean(dst && getLinkForPort(dst.node_key, p));
                          return (
                            <option key={p} value={p}>
                              {p} {used ? '(occupé)' : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1 block text-slate-400">Débit du lien</label>
                      <select
                        value={pendingLink.bandwidth}
                        onChange={(e) => setPendingLink({ ...pendingLink, bandwidth: e.target.value })}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-slate-100"
                      >
                        <option value="100 Mbps">100 Mbps</option>
                        <option value="1 Gbps">1 Gbps</option>
                        <option value="2.5 Gbps">2.5 Gbps</option>
                        <option value="10 Gbps SFP">10 Gbps SFP (Fibre)</option>
                        <option value="25 Gbps SFP28">25 Gbps SFP28</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-slate-400">Label personnalisé (opt.)</label>
                      <input
                        value={pendingLink.customLabel}
                        onChange={(e) => setPendingLink({ ...pendingLink, customLabel: e.target.value })}
                        placeholder={`${pendingLink.sourcePort || '?'} ↔ ${pendingLink.targetPort || '?'}`}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 font-mono text-slate-100"
                      />
                    </div>
                  </div>
                </>
              );
            })()}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setPendingLink(null)}
                className="rounded-lg border border-slate-700 px-3.5 py-2 text-slate-300 hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                type="submit"
                className="rounded-lg bg-sky-600 px-4 py-2 font-semibold text-white hover:bg-sky-500"
              >
                Connecter les ports
              </button>
            </div>
          </form>
        </div>
      )}
      {/* Link Throughput & Latency History Modal (click any cable!) */}
      {selectedLink && (() => {
        const srcNode = nodeMap.get(selectedLink.source_key);
        const dstNode = nodeMap.get(selectedLink.target_key);
        return (
          <div
            onClick={() => setSelectedLinkId(null)}
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-2xl space-y-4 rounded-2xl border border-slate-800 bg-slate-900 p-5 text-xs shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-slate-800 pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <Cable className="h-4 w-4 text-sky-400" />
                    <h3 className="text-sm font-bold text-white">
                      {srcNode?.name || selectedLink.source_key}
                      <span className="mx-1.5 text-slate-500">↔</span>
                      {dstNode?.name || selectedLink.target_key}
                    </h3>
                    <StatusBadge status={selectedLink.status} compact />
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-400">
                    <span>
                      {selectedLink.source_port || '?'} ↔ {selectedLink.target_port || '?'}
                    </span>
                    {selectedLink.bandwidth && <span>• {selectedLink.bandwidth}</span>}
                    {selectedLink.traffic_label && (
                      <span className="font-bold text-emerald-400">{selectedLink.traffic_label}</span>
                    )}
                    {selectedLink.latency_ms != null && (
                      <span className="text-sky-400">{selectedLink.latency_ms} ms</span>
                    )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedLinkId(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {/* Live on-the-fly Bandwidth editor */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/70 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-slate-300">
                    Bande passante du lien (modifiable à chaud)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      value={editBwDraft || selectedLink.bandwidth || ''}
                      onChange={(e) => setEditBwDraft(e.target.value)}
                      onFocus={() => {
                        if (!editBwDraft && selectedLink.bandwidth) setEditBwDraft(selectedLink.bandwidth);
                      }}
                      placeholder="ex: 1 Gbps, 500 Mbps..."
                      className="w-36 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-100 outline-none focus:border-sky-500"
                    />
                    <button
                      type="button"
                      disabled={savingBw}
                      onClick={() =>
                        handleUpdateLinkBandwidth(
                          selectedLink.id,
                          editBwDraft || selectedLink.bandwidth || ''
                        )
                      }
                      className="rounded-md bg-sky-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
                    >
                      {savingBw ? '...' : 'Appliquer'}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {['10 Mbps', '100 Mbps', '500 Mbps', '1 Gbps', '10 Gbps', '10 Gbps SFP', '40 Gbps', '100 Gbps'].map(
                    (preset) => {
                      const active = (selectedLink.bandwidth || '').toLowerCase() === preset.toLowerCase();
                      return (
                        <button
                          key={preset}
                          type="button"
                          disabled={savingBw}
                          onClick={() => handleUpdateLinkBandwidth(selectedLink.id, preset)}
                          className={`rounded-md border px-2 py-0.5 font-mono text-[10px] font-semibold transition ${
                            active
                              ? 'border-sky-500 bg-sky-600 text-white'
                              : 'border-slate-700 bg-slate-900 text-slate-300 hover:border-sky-500/60 hover:text-sky-300'
                          }`}
                        >
                          {preset}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  {selectedLink.traffic_service_id && (
                    <button
                      type="button"
                      onClick={() => setLinkChartMode('traffic')}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        linkChartMode === 'traffic'
                          ? 'bg-emerald-600 text-white'
                          : 'border border-slate-700 bg-slate-950 text-slate-300'
                      }`}
                    >
                      Débit SNMP (Mbps)
                    </button>
                  )}
                  {selectedLink.ping_service_id && (
                    <button
                      type="button"
                      onClick={() => setLinkChartMode('latency')}
                      className={`rounded-lg px-2.5 py-1 font-semibold ${
                        linkChartMode === 'latency'
                          ? 'bg-sky-600 text-white'
                          : 'border border-slate-700 bg-slate-950 text-slate-300'
                      }`}
                    >
                      Latence Ping (ms)
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-950 p-0.5">
                  {[
                    { h: 1, lbl: '1h' },
                    { h: 6, lbl: '6h' },
                    { h: 24, lbl: '24h' },
                    { h: 168, lbl: '7j' },
                  ].map((p) => (
                    <button
                      key={p.h}
                      type="button"
                      onClick={() => setLinkChartHours(p.h)}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        linkChartHours === p.h
                          ? 'bg-sky-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {p.lbl}
                    </button>
                  ))}
                </div>
              </div>

              {linkMetricsLoading ? (
                <div className="flex h-48 items-center justify-center text-slate-400">
                  Chargement de l'historique...
                </div>
              ) : linkMetrics && linkMetrics.points.length > 0 ? (
                <MetricChart data={linkMetrics} height={240} />
              ) : (
                <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-center text-slate-400">
                  <p>Aucune mesure historique disponible pour ce lien.</p>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Fais clic droit sur un des deux routeurs → « Activer débit réel SNMP (Rx/Tx) » pour tracer le débit.
                  </p>
                </div>
              )}

              <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteTopologyLink(selectedLink.id);
                    setSelectedLinkId(null);
                    await load();
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-1.5 font-semibold text-rose-400 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" /> Supprimer ce lien
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedLinkId(null)}
                  className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-1.5 font-semibold text-slate-200 hover:bg-slate-700"
                >
                  Fermer
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
