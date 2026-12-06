import React, { useEffect, useRef, useState } from 'react';
import {
  Cable,
  LayoutGrid,
  Link2,
  Play,
  Plus,
  Router,
  Settings2,
  Terminal,
  Trash2,
  Unlink,
  Wifi,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { TopologyData, TopologyLink, TopologyNode } from '../types';
import { StatusBadge } from '../components/StatusBadge';

interface TopologyPageProps {
  onOpenSsh: (address: string) => void;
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
    return (
      <g>
        <path
          d="M -18 12 H 18 A 10 10 0 0 0 19 -8 A 14 14 0 0 0 -8 -12 A 11 11 0 0 0 -18 12 Z"
          fill="#0c4a6e"
          stroke={statusColor}
          strokeWidth="2"
        />
        <text y="4" textAnchor="middle" className="fill-sky-200 font-mono text-[9px] font-bold">
          WAN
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

export const TopologyPage: React.FC<TopologyPageProps> = ({ onOpenSsh, onRefreshGlobal }) => {
  const [data, setData] = useState<TopologyData>({ nodes: [], links: [] });
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [linkMode, setLinkMode] = useState(false);
  const [linkSourceKey, setLinkSourceKey] = useState<string | null>(null);
  const [preselectedSourcePort, setPreselectedSourcePort] = useState<string>('');
  const [dragging, setDragging] = useState<{ key: string; dx: number; dy: number } | null>(null);
  const [checkingId, setCheckingId] = useState<number | null>(null);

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

  const load = async () => {
    const res = await api.getTopology();
    setData(res);
  };

  useEffect(() => {
    load();
    const timer = setInterval(load, 10000);
    return () => clearInterval(timer);
  }, []);

  const nodeMap = new Map<string, TopologyNode>();
  data.nodes.forEach((n) => nodeMap.set(n.node_key, n));
  const selectedNode = selectedKey ? nodeMap.get(selectedKey) || null : null;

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
    const rect = svg.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * 1120,
      y: ((e.clientY - rect.top) / rect.height) * 620,
    };
  };

  const handleNodeMouseDown = (e: React.MouseEvent, node: TopologyNode) => {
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
    const pt = getSvgCoords(e);
    setDragging({ key: node.node_key, dx: pt.x - node.x, dy: pt.y - node.y });
  };

  const handleSvgMouseMove = (e: React.MouseEvent) => {
    if (!dragging) return;
    const pt = getSvgCoords(e);
    const nx = Math.max(80, Math.min(1040, pt.x - dragging.dx));
    const ny = Math.max(55, Math.min(545, pt.y - dragging.dy));
    setData((prev) => ({
      ...prev,
      nodes: prev.nodes.map((n) => (n.node_key === dragging.key ? { ...n, x: nx, y: ny } : n)),
    }));
  };

  const handleSvgMouseUp = () => {
    if (!dragging) return;
    const node = nodeMap.get(dragging.key);
    setDragging(null);
    if (node) {
      if (node.kind === 'host') {
        api.saveTopologyNode(node.id, node.x, node.y, node.icon).catch(() => {});
      } else {
        api.updateCustomTopologyNode(node.id, { x: node.x, y: node.y }).catch(() => {});
      }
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
            onClick={async () => {
              await api.autoLayoutTopology();
              await load();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 font-medium text-slate-200 hover:bg-slate-800"
          >
            <LayoutGrid className="h-3.5 w-3.5" /> Auto-Disposition
          </button>
        </div>
      </div>

      {/* Add Unmanaged L2 Device Bar */}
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

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* Interactive Canvas */}
        <div className="relative overflow-hidden rounded-xl border border-slate-800 bg-slate-900/80 lg:col-span-8 xl:col-span-9">
          {data.nodes.length === 0 ? (
            <div className="flex h-[540px] flex-col items-center justify-center text-center text-xs text-slate-400">
              <Router className="mb-2 h-8 w-8 text-slate-600" />
              <p className="font-semibold text-slate-200">Aucun équipement sur la carte</p>
              <p className="mt-1">Ajoute des hôtes supervisés ou un Switch L2 non supervisé pour dessiner ta topologie.</p>
            </div>
          ) : (
            <svg
              ref={svgRef}
              viewBox="0 0 1120 620"
              className="h-[560px] w-full select-none bg-[#050b18]"
              onMouseMove={handleSvgMouseMove}
              onMouseUp={handleSvgMouseUp}
              onMouseLeave={handleSvgMouseUp}
              onClick={() => setSelectedKey(null)}
            >
              <defs>
                <pattern id="topo-grid" width="32" height="32" patternUnits="userSpaceOnUse">
                  <path d="M 32 0 L 0 0 0 32" fill="none" stroke="#1e293b" strokeWidth="0.6" opacity="0.45" />
                </pattern>
              </defs>
              <rect width="1120" height="620" fill="url(#topo-grid)" />

              {/* Links */}
              {data.links.map((lnk) => {
                const s = nodeMap.get(lnk.source_key);
                const t = nodeMap.get(lnk.target_key);
                if (!s || !t) return null;
                const color = STATUS_COLOR[lnk.status] || '#64748b';
                const mx = (s.x + t.x) / 2;
                const my = (s.y + t.y) / 2;
                const displayLbl =
                  lnk.label ||
                  (lnk.source_port || lnk.target_port
                    ? `${lnk.source_port || '?'} ↔ ${lnk.target_port || '?'}`
                    : '');
                return (
                  <g key={lnk.id}>
                    <line
                      x1={s.x}
                      y1={s.y}
                      x2={t.x}
                      y2={t.y}
                      stroke={color}
                      strokeWidth="3"
                      strokeOpacity="0.85"
                      strokeDasharray={
                        lnk.status === 'DOWN'
                          ? '6 4'
                          : lnk.status === 'UNMANAGED'
                          ? '4 4'
                          : undefined
                      }
                    />
                    {(displayLbl || lnk.bandwidth) && (
                      <g transform={`translate(${mx}, ${my})`}>
                        <rect
                          x="-70"
                          y="-11"
                          width="140"
                          height="20"
                          rx="5"
                          fill="#0f172a"
                          stroke={color}
                          strokeWidth="1"
                          opacity="0.95"
                        />
                        <text
                          y="3"
                          textAnchor="middle"
                          className="fill-slate-200 font-mono text-[9px]"
                        >
                          {[displayLbl, lnk.bandwidth].filter(Boolean).join(' • ').slice(0, 26)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Nodes */}
              {data.nodes.map((node) => {
                const color = STATUS_COLOR[node.effective_status] || '#64748b';
                const isSelected = selectedKey === node.node_key || linkSourceKey === node.node_key;
                const isCustom = node.kind === 'custom';
                return (
                  <g
                    key={node.node_key}
                    transform={`translate(${node.x}, ${node.y})`}
                    onMouseDown={(e) => handleNodeMouseDown(e, node)}
                    onClick={(e) => e.stopPropagation()}
                    className="cursor-grab active:cursor-grabbing"
                  >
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
                      fill="#0f172a"
                      fillOpacity="0.92"
                      stroke={isSelected ? '#38bdf8' : isCustom ? '#0284c7' : '#1e293b'}
                      strokeWidth="1"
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
                      className={isCustom ? 'fill-sky-400 font-mono text-[9px]' : 'fill-slate-400 font-mono text-[9.5px]'}
                    >
                      {node.address.slice(0, 22)}
                    </text>
                  </g>
                );
              })}
            </svg>
          )}
        </div>

        {/* Side Inspector */}
        <div className="max-h-[562px] overflow-y-auto rounded-xl border border-slate-800 bg-slate-900/80 p-4 text-xs lg:col-span-4 xl:col-span-3">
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
                <div className="grid grid-cols-2 gap-2">
                  <button
                    onClick={() => onOpenSsh(selectedNode.address)}
                    className="inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1.5 font-semibold text-white hover:bg-emerald-500"
                  >
                    <Terminal className="h-3.5 w-3.5" /> SSH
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
                          <div className="min-w-0">
                            <div className="truncate font-semibold text-slate-200">
                              ↔ {peer?.name || peerKey}
                            </div>
                            <div className="truncate font-mono text-[10px] text-slate-400">
                              {lnk.label || `${lnk.source_port || ''} ↔ ${lnk.target_port || ''}`}{' '}
                              {lnk.bandwidth ? `• ${lnk.bandwidth}` : ''}
                            </div>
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
      </div>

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
    </div>
  );
};
