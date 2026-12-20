import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CreditCard,
  Plus,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { cacheRecords, enqueueOfflineMutation, getCachedRecords } from '../lib/offline-sync';
import type { OrderCalculationSummary, WindowCalculationResult } from '../shared/calculation-engine';
import { CURTAIN_TYPES, DEFAULT_ROOM_CATEGORIES } from '../shared/rbac';

interface WindowRow {
  id: number;
  orderId: number;
  roomCategory: string;
  windowCode: string;
  curtainType: string;
  width: number;
  height: number;
  unit: string;
  bracketType: string | null;
  bracketQty: number;
  beltRequired: boolean;
  sideHookQty: number;
  endCapType: string | null;
  endCapQty: number;
  frontCloth: string | null;
  backCloth: string | null;
  cloth1: string | null;
  cloth2: string | null;
  cloth3: string | null;
  notes: string | null;
  liveCalculation: WindowCalculationResult;
}

interface OrderOption {
  id: number;
  orderNumber: string;
  customerName: string;
  advanceTotalInr: number;
  totalPaidInr: number;
  totalOrderValueInr: number;
}

interface PaymentRow {
  id: number;
  amountInr: number;
  paymentType: string;
  method: string;
  paymentDate: string;
  transactionRef: string | null;
  recordedByName: string | null;
}

const WindowDiagramSVG: React.FC<{ win: WindowRow }> = ({ win }) => {
  const isDouble = win.curtainType.startsWith('Double Curtain');
  const isInside = win.curtainType.includes('Inside the Window');
  const isRing = win.curtainType.includes('Ring');
  const isRipple = win.curtainType.includes('Ripple');

  return (
    <svg
      viewBox="0 0 220 150"
      className="h-32 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4]"
      aria-label={`Diagram for ${win.windowCode}`}
    >
      {/* Window recess frame */}
      <rect
        x="42"
        y="30"
        width="136"
        height="96"
        fill="#FFFFFF"
        stroke="#A8A29E"
        strokeWidth="2"
      />
      <line x1="110" y1="30" x2="110" y2="126" stroke="#D6D3D1" strokeWidth="1.5" />
      <line x1="42" y1="78" x2="178" y2="78" stroke="#D6D3D1" strokeWidth="1.5" />

      {/* Rod / Track */}
      <line
        x1={isInside ? 46 : 26}
        y1={isInside ? 36 : 20}
        x2={isInside ? 174 : 194}
        y2={isInside ? 36 : 20}
        stroke="#065F46"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
      {isDouble && (
        <line
          x1="30"
          y1="27"
          x2="190"
          y2="27"
          stroke="#57534E"
          strokeWidth="2"
          strokeDasharray="4 2"
        />
      )}

      {/* Drapery Panels */}
      <path
        d={`M${isInside ? 46 : 32} ${isInside ? 38 : 22} H78 V134 Q55 128 ${
          isInside ? 46 : 32
        } 134 Z`}
        fill="#065F46"
        fillOpacity={isDouble ? '0.24' : '0.18'}
        stroke="#065F46"
        strokeWidth="1.2"
      />
      <path
        d={`M142 ${isInside ? 38 : 22} H${isInside ? 174 : 188} V134 Q165 128 142 134 Z`}
        fill="#065F46"
        fillOpacity={isDouble ? '0.24' : '0.18'}
        stroke="#065F46"
        strokeWidth="1.2"
      />

      {/* Heading style indicator */}
      {isRing &&
        [44, 56, 68, 150, 162, 174].map((cx) => (
          <circle
            key={cx}
            cx={cx}
            cy={isInside ? 38 : 22}
            r="3"
            fill="none"
            stroke="#065F46"
            strokeWidth="1.4"
          />
        ))}
      {isRipple && (
        <path
          d="M36 25 Q45 31 54 25 T72 25 M146 25 Q155 31 164 25 T182 25"
          fill="none"
          stroke="#065F46"
          strokeWidth="1.3"
        />
      )}

      {/* Tie-back belts */}
      {win.beltRequired && (
        <>
          <line x1="32" y1="88" x2="74" y2="88" stroke="#B45309" strokeWidth="3" />
          <line x1="146" y1="88" x2="188" y2="88" stroke="#B45309" strokeWidth="3" />
        </>
      )}

      {/* Dimension labels */}
      <text
        x="110"
        y="145"
        textAnchor="middle"
        className="fill-[#1C1917] font-mono text-[10px]"
      >
        {win.width || 0} × {win.height || 0} {win.unit}
      </text>
    </svg>
  );
};

interface MeasurementsViewProps {
  initialOrderId?: number | null;
}

export const MeasurementsView: React.FC<MeasurementsViewProps> = ({ initialOrderId }) => {
  const { getAuthHeaders, canAccess } = useAuth();
  const [orders, setOrders] = useState<OrderOption[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState<number | null>(initialOrderId ?? null);
  const [windowsList, setWindowsList] = useState<WindowRow[]>([]);
  const [summary, setSummary] = useState<OrderCalculationSummary | null>(null);
  const [bracketTypes, setBracketTypes] = useState<Array<{ id: number; name: string }>>([]);
  const [paymentsList, setPaymentsList] = useState<PaymentRow[]>([]);

  const [roomCounts, setRoomCounts] = useState<Record<string, number>>({
    'Centre Hall': 0,
    Hall: 0,
    Bedroom: 0,
    Upstairs: 0,
    'Other Rooms': 0,
    Doors: 0,
  });
  const [customRoomName, setCustomRoomName] = useState('');
  const [customRoomCount, setCustomRoomCount] = useState(1);
  const [defaultCurtainType, setDefaultCurtainType] = useState<string>(CURTAIN_TYPES[0]);
  const [defaultUnit, setDefaultUnit] = useState<'inches' | 'cm' | 'feet'>('inches');

  const [newBracketName, setNewBracketName] = useState('');
  const [showBracketAdd, setShowBracketAdd] = useState(false);

  const [advAmount, setAdvAmount] = useState('');
  const [advMethod, setAdvMethod] = useState('UPI');
  const [advDate, setAdvDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [advRef, setAdvRef] = useState('');

  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const loadOrderContext = useCallback(async () => {
    setLoading(true);
    try {
      const headers = await getAuthHeaders();
      const [ordersRes, bracketsRes] = await Promise.all([
        fetch('/api/customers-orders', { headers }),
        fetch('/api/bracket-types', { headers }),
      ]);
      const ordersBody = await ordersRes.json();
      const bracketsBody = await bracketsRes.json();

      const loadedOrders: OrderOption[] = ordersBody.orders || [];
      setOrders(loadedOrders);
      setBracketTypes(bracketsBody.bracketTypes || []);

      const targetId =
        selectedOrderId || initialOrderId || (loadedOrders[0] ? loadedOrders[0].id : null);
      if (targetId) {
        setSelectedOrderId(targetId);
        const [winRes, payRes] = await Promise.all([
          fetch(`/api/orders/${targetId}/windows`, { headers }),
          fetch(`/api/orders/${targetId}/payments`, { headers }).catch(() => null),
        ]);
        const winBody = await winRes.json();
        if (winRes.ok) {
          setWindowsList(winBody.windows || []);
          setSummary(winBody.summary || null);
          await cacheRecords(`measurements:${targetId}`, winBody);
        }
        if (payRes && payRes.ok) {
          const payBody = await payRes.json();
          setPaymentsList(payBody.payments || []);
        }
      }
    } catch {
      if (selectedOrderId) {
        const cached = await getCachedRecords<{
          windows: WindowRow[];
          summary: OrderCalculationSummary;
        }>(`measurements:${selectedOrderId}`);
        if (cached?.data) {
          setWindowsList(cached.data.windows || []);
          setSummary(cached.data.summary || null);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [getAuthHeaders, initialOrderId, selectedOrderId]);

  useEffect(() => {
    void loadOrderContext();
  }, [loadOrderContext]);

  const handleGenerateWindows = async () => {
    if (!selectedOrderId) return;
    const rooms = Object.entries(roomCounts)
      .filter(([, count]) => count > 0)
      .map(([roomCategory, count]) => ({
        roomCategory,
        count,
        defaultCurtainType,
        unit: defaultUnit,
      }));
    if (customRoomName.trim() && customRoomCount > 0) {
      rooms.push({
        roomCategory: customRoomName.trim(),
        count: customRoomCount,
        defaultCurtainType,
        unit: defaultUnit,
      });
    }
    if (rooms.length === 0) return;

    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}/windows/generate`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ rooms }),
    });
    if (res.ok) {
      setRoomCounts({
        'Centre Hall': 0,
        Hall: 0,
        Bedroom: 0,
        Upstairs: 0,
        'Other Rooms': 0,
        Doors: 0,
      });
      setCustomRoomName('');
      setFeedback('Generated window measurement cards.');
      await loadOrderContext();
    }
  };

  const handleFieldChange = (id: number, field: keyof WindowRow, value: unknown) => {
    setWindowsList((prev) =>
      prev.map((w) => (w.id === id ? { ...w, [field]: value } : w))
    );
  };

  const handleSaveWindow = async (win: WindowRow) => {
    setSavingId(win.id);
    setFeedback(null);

    if (!navigator.onLine) {
      await enqueueOfflineMutation({
        type: 'save_window_measurement',
        label: `Save window ${win.roomCategory} · ${win.windowCode}`,
        endpoint: `/api/windows/${win.id}`,
        method: 'PATCH',
        payload: {
          roomCategory: win.roomCategory,
          windowCode: win.windowCode,
          curtainType: win.curtainType,
          width: Number(win.width),
          height: Number(win.height),
          unit: win.unit,
          bracketType: win.bracketType,
          bracketQty: Number(win.bracketQty),
          beltRequired: win.beltRequired,
          sideHookQty: Number(win.sideHookQty),
          endCapType: win.endCapType,
          endCapQty: Number(win.endCapQty),
          frontCloth: win.frontCloth,
          backCloth: win.backCloth,
          cloth1: win.cloth1,
          cloth2: win.cloth2,
          cloth3: win.cloth3,
          notes: win.notes,
        },
      });
      setSavingId(null);
      setFeedback(`Saved ${win.windowCode} to offline queue.`);
      return;
    }

    try {
      const headers = await getAuthHeaders();
      const res = await fetch(`/api/windows/${win.id}`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({
          roomCategory: win.roomCategory,
          windowCode: win.windowCode,
          curtainType: win.curtainType,
          width: Number(win.width),
          height: Number(win.height),
          unit: win.unit,
          bracketType: win.bracketType,
          bracketQty: Number(win.bracketQty),
          beltRequired: win.beltRequired,
          sideHookQty: Number(win.sideHookQty),
          endCapType: win.endCapType,
          endCapQty: Number(win.endCapQty),
          frontCloth: win.frontCloth,
          backCloth: win.backCloth,
          cloth1: win.cloth1,
          cloth2: win.cloth2,
          cloth3: win.cloth3,
          notes: win.notes,
        }),
      });
      if (res.ok) {
        setFeedback(`Saved ${win.windowCode} and recalculated materials.`);
        await loadOrderContext();
      }
    } finally {
      setSavingId(null);
    }
  };

  const handleDeleteWindow = async (id: number) => {
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/windows/${id}`, { method: 'DELETE', headers });
    if (res.ok) {
      setConfirmDeleteId(null);
      setFeedback('Window card deleted.');
      await loadOrderContext();
    }
  };

  const handleAddBracketType = async () => {
    if (!newBracketName.trim()) return;
    const headers = await getAuthHeaders();
    const res = await fetch('/api/bracket-types', {
      method: 'POST',
      headers,
      body: JSON.stringify({ name: newBracketName }),
    });
    if (res.ok) {
      setNewBracketName('');
      setShowBracketAdd(false);
      await loadOrderContext();
    }
  };

  const handleRecordAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedOrderId || !advAmount) return;
    const headers = await getAuthHeaders();
    const res = await fetch(`/api/orders/${selectedOrderId}/payments`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        amountInr: Number(advAmount),
        paymentType: 'advance',
        method: advMethod,
        paymentDate: advDate,
        transactionRef: advRef || null,
      }),
    });
    const body = await res.json();
    if (res.ok) {
      setAdvAmount('');
      setAdvRef('');
      setFeedback('Advance payment recorded.');
      await loadOrderContext();
    } else {
      setFeedback(body.error || 'Could not record advance.');
    }
  };

  const handleRecalculateSnapshot = async () => {
    if (!selectedOrderId) return;
    const headers = await getAuthHeaders();
    await fetch(`/api/orders/${selectedOrderId}/recalculate`, { method: 'POST', headers });
    setFeedback('Recalculated order calculation snapshot from current settings.');
    await loadOrderContext();
  };

  const currentOrder = orders.find((o) => o.id === selectedOrderId);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-2xl font-bold text-[#1C1917]">
            Curtain Measurement &amp; Calculation Sheet
          </h2>
          <p className="mt-1 text-sm text-[#57534E]">
            Generate room-by-room window cards, enter dimensions, and review calculated cloth &amp;
            hardware totals.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <select
            value={selectedOrderId ?? ''}
            onChange={(e) => setSelectedOrderId(Number(e.target.value))}
            className="rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-sm font-medium text-[#1C1917] min-h-[42px]"
          >
            {orders.length === 0 && <option value="">No orders available</option>}
            {orders.map((o) => (
              <option key={o.id} value={o.id}>
                {o.orderNumber} — {o.customerName}
              </option>
            ))}
          </select>

          {canAccess('settings', 'canEdit') && selectedOrderId && (
            <button
              type="button"
              onClick={() => void handleRecalculateSnapshot()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4DFD5] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2EFE9] min-h-[42px]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Recalculate Snapshot</span>
            </button>
          )}
        </div>
      </div>

      {feedback && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3.5 text-sm text-emerald-950">
          {feedback}
        </div>
      )}

      {!selectedOrderId ? (
        <div className="rounded-xl border border-[#E4DFD5] bg-white p-10 text-center text-sm text-[#57534E]">
          Create a customer order first to enter room and window measurements.
        </div>
      ) : (
        <>
          {/* Room & Window Count Generator */}
          {canAccess('measurements', 'canCreate') && (
            <section className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3">
                <h3 className="font-display text-base font-semibold text-[#1C1917]">
                  Room &amp; Window Generator
                </h3>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <select
                    value={defaultCurtainType}
                    onChange={(e) => setDefaultCurtainType(e.target.value)}
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                  >
                    {CURTAIN_TYPES.map((ct) => (
                      <option key={ct} value={ct}>
                        Default: {ct}
                      </option>
                    ))}
                  </select>
                  <select
                    value={defaultUnit}
                    onChange={(e) =>
                      setDefaultUnit(e.target.value as 'inches' | 'cm' | 'feet')
                    }
                    className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5"
                  >
                    <option value="inches">Unit: Inches</option>
                    <option value="cm">Unit: Centimetres</option>
                    <option value="feet">Unit: Feet</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
                {DEFAULT_ROOM_CATEGORIES.map((cat) => (
                  <div key={cat} className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3">
                    <label className="block text-xs font-medium text-[#1C1917]">{cat}</label>
                    <input
                      type="number"
                      min={0}
                      max={30}
                      value={roomCounts[cat] ?? 0}
                      onChange={(e) =>
                        setRoomCounts((prev) => ({
                          ...prev,
                          [cat]: Math.max(0, Number(e.target.value)),
                        }))
                      }
                      className="mt-1.5 w-full rounded-md border border-[#E4DFD5] bg-white px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
                <div className="flex flex-wrap items-end gap-2">
                  <div>
                    <label className="block text-xs text-[#57534E]">
                      Custom Room (e.g. Bedroom 1)
                    </label>
                    <input
                      type="text"
                      value={customRoomName}
                      onChange={(e) => setCustomRoomName(e.target.value)}
                      placeholder="Bedroom 1"
                      className="mt-1 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-1.5 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#57534E]">Count</label>
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={customRoomCount}
                      onChange={(e) => setCustomRoomCount(Math.max(1, Number(e.target.value)))}
                      className="mt-1 w-20 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-1.5 font-mono text-sm"
                    />
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleGenerateWindows()}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#065F46] px-4 py-2.5 text-sm font-medium text-white hover:bg-[#047857] min-h-[44px]"
                >
                  <Plus className="h-4 w-4" />
                  <span>Generate Window Cards</span>
                </button>
              </div>
            </section>
          )}

          {/* Individual Window Measurement Cards */}
          {loading ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Loading window cards...
            </div>
          ) : windowsList.length === 0 ? (
            <div className="rounded-xl border border-[#E4DFD5] bg-white p-8 text-center text-sm text-[#57534E]">
              Enter counts above to generate window measurement cards for this order.
            </div>
          ) : (
            <div className="space-y-5">
              {windowsList.map((win) => (
                <article
                  key={win.id}
                  className="rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E4DFD5] pb-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-bold text-[#065F46]">
                        {win.windowCode}
                      </span>
                      <span className="text-xs text-[#57534E]">·</span>
                      <span className="text-sm font-semibold text-[#1C1917]">
                        {win.roomCategory}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {canAccess('measurements', 'canEdit') && (
                        <>
                          <button
                            type="button"
                            disabled={savingId === win.id}
                            onClick={() => void handleSaveWindow(win)}
                            className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#047857] min-h-[36px]"
                          >
                            <Save className="h-3.5 w-3.5" />
                            <span>{savingId === win.id ? 'Saving...' : 'Save Card'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(win.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-red-200 px-2.5 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 min-h-[36px]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            <span>Delete</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                    {/* Left: Visual Diagram + Calculated Output */}
                    <div className="lg:col-span-4 space-y-3">
                      <WindowDiagramSVG win={win} />

                      <div className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5 text-xs space-y-2">
                        <p className="font-semibold text-[#1C1917]">
                          Calculated Window Requirements
                        </p>
                        {!win.liveCalculation?.configured ? (
                          <div className="flex items-start gap-2 text-amber-900">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                            <div>
                              <p className="font-medium">Needs Management Input</p>
                              <p className="mt-0.5 text-[11px] text-amber-800">
                                {win.liveCalculation?.message}
                              </p>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-1">
                            <p className="font-mono text-[#1C1917]">
                              Pipe Length: {win.liveCalculation.pipeLengthInches} in (
                              {win.liveCalculation.pipeLengthFeet} ft)
                            </p>
                            {win.liveCalculation.materials.map((m, idx) => (
                              <div
                                key={`${m.category}-${idx}`}
                                className="flex items-center justify-between text-[#57534E]"
                              >
                                <span className="truncate pr-2">{m.itemName}</span>
                                <span className="font-mono font-semibold text-[#1C1917] tabular-nums">
                                  {m.qty} {m.unit}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right: Measurement Inputs */}
                    <div className="lg:col-span-8 grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs">
                      <div className="sm:col-span-2">
                        <label className="block font-medium text-[#1C1917]">Curtain Type</label>
                        <select
                          value={win.curtainType}
                          onChange={(e) => handleFieldChange(win.id, 'curtainType', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        >
                          {CURTAIN_TYPES.map((ct) => (
                            <option key={ct} value={ct}>
                              {ct}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Unit</label>
                        <select
                          value={win.unit}
                          onChange={(e) => handleFieldChange(win.id, 'unit', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        >
                          <option value="inches">Inches</option>
                          <option value="cm">Centimetres</option>
                          <option value="feet">Feet</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Width / Length</label>
                        <input
                          type="number"
                          step="0.1"
                          value={win.width}
                          onChange={(e) => handleFieldChange(win.id, 'width', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Height</label>
                        <input
                          type="number"
                          step="0.1"
                          value={win.height}
                          onChange={(e) => handleFieldChange(win.id, 'height', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Window Code</label>
                        <input
                          type="text"
                          value={win.windowCode}
                          onChange={(e) => handleFieldChange(win.id, 'windowCode', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between">
                          <label className="font-medium text-[#1C1917]">Bracket Type</label>
                          <button
                            type="button"
                            onClick={() => setShowBracketAdd((v) => !v)}
                            className="text-[11px] font-medium text-[#065F46] hover:underline"
                          >
                            + New Type
                          </button>
                        </div>
                        <select
                          value={win.bracketType || ''}
                          onChange={(e) => handleFieldChange(win.id, 'bracketType', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        >
                          <option value="">Standard Bracket</option>
                          {bracketTypes.map((bt) => (
                            <option key={bt.id} value={bt.name}>
                              {bt.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">No. of Brackets</label>
                        <input
                          type="number"
                          min={0}
                          value={win.bracketQty}
                          onChange={(e) => handleFieldChange(win.id, 'bracketQty', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Belt Required</label>
                        <select
                          value={win.beltRequired ? 'yes' : 'no'}
                          onChange={(e) =>
                            handleFieldChange(win.id, 'beltRequired', e.target.value === 'yes')
                          }
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        >
                          <option value="no">No</option>
                          <option value="yes">Yes</option>
                        </select>
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Side Hook Qty</label>
                        <input
                          type="number"
                          min={0}
                          value={win.sideHookQty}
                          onChange={(e) => handleFieldChange(win.id, 'sideHookQty', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">End Cap Type</label>
                        <input
                          type="text"
                          value={win.endCapType || ''}
                          onChange={(e) => handleFieldChange(win.id, 'endCapType', e.target.value)}
                          placeholder="e.g. Ball / Finial"
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">End Cap Qty</label>
                        <input
                          type="number"
                          min={0}
                          value={win.endCapQty}
                          onChange={(e) => handleFieldChange(win.id, 'endCapQty', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">
                          Front Curtain Cloth
                        </label>
                        <input
                          type="text"
                          value={win.frontCloth || ''}
                          onChange={(e) => handleFieldChange(win.id, 'frontCloth', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">
                          Back Curtain Cloth
                        </label>
                        <input
                          type="text"
                          value={win.backCloth || ''}
                          onChange={(e) => handleFieldChange(win.id, 'backCloth', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Cloth 1</label>
                        <input
                          type="text"
                          value={win.cloth1 || ''}
                          onChange={(e) => handleFieldChange(win.id, 'cloth1', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Cloth 2</label>
                        <input
                          type="text"
                          value={win.cloth2 || ''}
                          onChange={(e) => handleFieldChange(win.id, 'cloth2', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div>
                        <label className="block font-medium text-[#1C1917]">Cloth 3</label>
                        <input
                          type="text"
                          value={win.cloth3 || ''}
                          onChange={(e) => handleFieldChange(win.id, 'cloth3', e.target.value)}
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>

                      <div className="sm:col-span-3">
                        <label className="block font-medium text-[#1C1917]">Additional Notes</label>
                        <input
                          type="text"
                          value={win.notes || ''}
                          onChange={(e) => handleFieldChange(win.id, 'notes', e.target.value)}
                          placeholder="Pelmet clearance, arch detail, wall type..."
                          className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                        />
                      </div>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}

          {/* Add Bracket Type Bar */}
          {showBracketAdd && (
            <div className="flex flex-wrap items-center gap-3 rounded-xl border border-[#E4DFD5] bg-white p-4">
              <input
                type="text"
                value={newBracketName}
                onChange={(e) => setNewBracketName(e.target.value)}
                placeholder="Enter custom bracket type (e.g. Heavy L-Bracket)"
                className="flex-1 rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-3 py-2 text-sm"
              />
              <button
                type="button"
                onClick={() => void handleAddBracketType()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#065F46] px-4 py-2 text-xs font-medium text-white"
              >
                <Check className="h-4 w-4" />
                <span>Save Bracket Type</span>
              </button>
            </div>
          )}

          {/* Per-Room & Total Order Material Summary + Advance Payment */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            <section className="lg:col-span-7 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <h3 className="font-display text-base font-semibold text-[#1C1917] border-b border-[#E4DFD5] pb-3">
                Order Material Summary (Per Room &amp; Total)
              </h3>
              {!summary || summary.totalWindows === 0 ? (
                <p className="text-sm text-[#57534E]">No measurements entered yet.</p>
              ) : (
                <div className="space-y-4 text-sm">
                  {summary.byRoom.map((room) => (
                    <div
                      key={room.roomCategory}
                      className="rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] p-3.5"
                    >
                      <div className="flex items-center justify-between font-medium text-[#1C1917]">
                        <span>
                          {room.roomCategory} ({room.windowCount} windows)
                        </span>
                        <span className="font-mono text-xs">
                          Cloth: {room.totalClothMetres} m · Pipe: {room.totalPipeFeet} ft
                        </span>
                      </div>
                    </div>
                  ))}

                  {summary.consolidatedMaterials.length > 0 && (
                    <div className="border-t border-[#E4DFD5] pt-3">
                      <p className="mb-2 text-xs font-semibold text-[#57534E]">
                        Consolidated Order Totals
                      </p>
                      <div className="divide-y divide-[#E4DFD5]">
                        {summary.consolidatedMaterials.map((m, i) => (
                          <div key={i} className="flex justify-between py-1.5 text-xs">
                            <span className="text-[#1C1917]">{m.itemName}</span>
                            <span className="font-mono font-semibold tabular-nums">
                              {m.qty} {m.unit}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>

            {/* Order-Level Advance Payment */}
            <section className="lg:col-span-5 rounded-xl border border-[#E4DFD5] bg-white p-5 space-y-4">
              <div className="flex items-center justify-between border-b border-[#E4DFD5] pb-3">
                <div className="flex items-center gap-2">
                  <CreditCard className="h-4 w-4 text-[#065F46]" />
                  <h3 className="font-display text-base font-semibold text-[#1C1917]">
                    Advance Payment
                  </h3>
                </div>
                <span className="font-mono text-xs font-semibold text-[#065F46]">
                  Advance: ₹{currentOrder?.advanceTotalInr ?? 0}
                </span>
              </div>

              <form onSubmit={(e) => void handleRecordAdvance(e)} className="space-y-3 text-xs">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-[#1C1917]">Amount (INR ₹)</label>
                    <input
                      type="number"
                      min={1}
                      required
                      value={advAmount}
                      onChange={(e) => setAdvAmount(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-sm"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#1C1917]">Method</label>
                    <select
                      value={advMethod}
                      onChange={(e) => setAdvMethod(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-sm"
                    >
                      <option value="UPI">UPI</option>
                      <option value="Cash">Cash</option>
                      <option value="Bank Transfer">Bank Transfer</option>
                      <option value="Card">Card</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-medium text-[#1C1917]">Date</label>
                    <input
                      type="date"
                      value={advDate}
                      onChange={(e) => setAdvDate(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 font-mono text-xs"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#1C1917]">Reference</label>
                    <input
                      type="text"
                      value={advRef}
                      onChange={(e) => setAdvRef(e.target.value)}
                      placeholder="UPI / Receipt #"
                      className="mt-1 w-full rounded-lg border border-[#E4DFD5] bg-[#FAF8F4] px-2.5 py-2 text-xs"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  className="w-full rounded-lg bg-[#065F46] py-2.5 text-sm font-medium text-white hover:bg-[#047857]"
                >
                  Record Advance Payment
                </button>
              </form>

              {paymentsList.length > 0 && (
                <div className="border-t border-[#E4DFD5] pt-3 space-y-2 text-xs">
                  <p className="font-semibold text-[#57534E]">Payment History</p>
                  {paymentsList.map((p) => (
                    <div key={p.id} className="flex justify-between">
                      <span>
                        {p.paymentDate} · {p.paymentType} ({p.method})
                      </span>
                      <span className="font-mono font-semibold">₹{p.amountInr}</span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      {/* Delete Confirmation Modal */}
      {confirmDeleteId !== null && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-[#E4DFD5] bg-white p-6 shadow-xl">
            <h4 className="font-display text-base font-bold text-[#1C1917]">
              Delete Window Card?
            </h4>
            <p className="mt-2 text-sm text-[#57534E]">
              This removes the window measurement and updates the consolidated order material list.
            </p>
            <div className="mt-5 flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                className="rounded-lg border border-[#E4DFD5] px-4 py-2 text-sm"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleDeleteWindow(confirmDeleteId)}
                className="rounded-lg bg-red-700 px-4 py-2 text-sm font-medium text-white hover:bg-red-800"
              >
                Confirm Delete
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
