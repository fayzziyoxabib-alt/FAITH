import type { ReactNode } from 'react';
import type { Motif } from './cover-topics';

/**
 * The drawings behind <Cover> and <AppIcon>. Each one shows what the thing is: a route for
 * logistics, a bank card for fintech, a player for a course. Everything is drawn on a 320×200
 * stage (covers) or a 48×48 one (icons) in black, white and the one green.
 */
const NEON = '#00FF66';
const ink = (o: number) => `rgba(255,255,255,${o})`;
const green = (o: number) => `rgba(0,255,102,${o})`;

export type Rand = (max: number) => number;
type Draw = (r: Rand, glass: string) => ReactNode;

/** A dark pane of glass with a hairline border, the body of most drawings. */
function Pane({ x, y, w, h, r = 9, glass, o = 1 }: { x: number; y: number; w: number; h: number; r?: number; glass: string; o?: number }) {
  return (
    <g opacity={o}>
      <rect x={x} y={y} width={w} height={h} rx={r} fill="#0B0B0B" />
      <rect x={x} y={y} width={w} height={h} rx={r} fill={glass} stroke={ink(0.2)} strokeWidth="0.8" />
    </g>
  );
}
const Line = ({ x, y, w, h = 4, c = ink(0.3) }: { x: number; y: number; w: number; h?: number; c?: string }) => <rect x={x} y={y} width={w} height={h} rx={h / 2} fill={c} />;
const Dots = ({ x, y }: { x: number; y: number }) => <>{[0, 1, 2].map((i) => <circle key={i} cx={x + i * 7} cy={y} r="2" fill={i === 2 ? NEON : ink(0.28)} />)}</>;
const Person = ({ x, y, s = 1, on }: { x: number; y: number; s?: number; on?: boolean }) => (
  <g transform={`translate(${x} ${y}) scale(${s})`}>
    <circle r="15" fill="#0B0B0B" stroke={on ? NEON : ink(0.35)} strokeWidth="1.2" />
    <circle cy="-4" r="4.2" fill={on ? NEON : ink(0.75)} /><path d="M-8 8.5 Q-8 2 0 2 Q8 2 8 8.5 Z" fill={on ? NEON : ink(0.75)} />
  </g>
);

const DRAW: Record<Motif, Draw> = {
  code: (r, g) => (
    <>
      <Pane x={76} y={38} w={168} h={124} glass={g} /><Dots x={87} y={49} /><path d="M76 59 H244" stroke={ink(0.12)} strokeWidth="0.8" />
      {[0, 10, 10, 20, 20, 10, 0].map((indent, i) => (
        <g key={i}>
          <text x="86" y={74.5 + i * 12.5} fontSize="6" fontFamily="monospace" fill={ink(0.25)}>{i + 1}</text>
          <Line x={99 + indent} y={70 + i * 12.5} w={18 + r(16)} c={i % 3 === 1 ? NEON : ink(0.55)} />
          <Line x={123 + indent + 14} y={70 + i * 12.5} w={22 + r(44)} c={ink(0.22)} />
        </g>
      ))}
    </>
  ),
  market: (r, g) => (
    <>
      <Pane x={70} y={34} w={180} h={132} glass={g} /><Dots x={81} y={45} /><rect x="112" y="41" width="96" height="8" rx="4" fill={ink(0.08)} />
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const on = i === 1 + r(4); const x = 81 + (i % 3) * 54; const y = 58 + Math.floor(i / 3) * 52;
        return (
          <g key={i}><rect x={x} y={y} width="48" height="30" rx="5" fill={i === 1 ? green(0.9) : ink(0.08 + (i % 4) * 0.04)} /><Line x={x} y={y + 35} w={30} h={3} c={ink(0.5)} /><Line x={x} y={y + 41} w={16} h={3} c={on || i === 1 ? NEON : ink(0.22)} /></g>
        );
      })}
    </>
  ),
  route: (_r, g) => (
    <>
      <Pane x={64} y={34} w={192} h={132} glass={g} />
      <g stroke={ink(0.09)} strokeWidth="5" fill="none"><path d="M64 78 H256 M64 126 H256 M112 34 V166 M166 34 V166 M214 34 V166" /></g>
      <path d="M92 142 V126 H166 V78 H226 V62" stroke={green(0.25)} strokeWidth="9" fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <path d="M92 142 V126 H166 V78 H226 V62" stroke={NEON} strokeWidth="2.6" fill="none" strokeLinejoin="round" strokeLinecap="round" />
      <circle cx="92" cy="142" r="6" fill="#000" stroke={NEON} strokeWidth="2.4" />
      <path d="M226 66 C214 52 216 40 226 40 C236 40 238 52 226 66 Z" fill="#fff" /><circle cx="226" cy="49" r="3.4" fill="#000" />
      <g transform="translate(152 89)"><rect width="18" height="13" rx="2" fill="#fff" /><path d="M18 4 H24 L28 9 V13 H18 Z" fill={ink(0.8)} /><circle cx="6" cy="14" r="3" fill="#000" stroke="#fff" /><circle cx="22" cy="14" r="3" fill="#000" stroke="#fff" /></g>
    </>
  ),
  slides: (r, g) => {
    const p = [0, 1, 2, 3, 4].map((i) => 118 - i * 8 - r(10));
    return (
      <>
        <g transform="rotate(-7 160 100)"><Pane x={78} y={44} w={156} h={96} glass={g} o={0.45} /></g><g transform="rotate(-3 160 100)"><Pane x={82} y={48} w={156} h={96} glass={g} o={0.7} /></g>
        <Pane x={86} y={52} w={156} h={98} glass={g} /><Line x={98} y={64} w={54} h={6} c="#fff" /><Line x={98} y={75} w={34} h={3.5} />
        <path d={`M98 138 L98 ${p[0]! + 8} L130 ${p[1]! + 6} L162 ${p[2]} L194 ${p[3]! - 4} L230 ${p[4]! - 8} L230 138 Z`} fill={green(0.16)} />
        <path d={`M98 ${p[0]! + 8} L130 ${p[1]! + 6} L162 ${p[2]} L194 ${p[3]! - 4} L230 ${p[4]! - 8}`} stroke={NEON} strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx="230" cy={p[4]! - 8} r="4.5" fill={NEON} /><circle cx="230" cy={p[4]! - 8} r="9" fill={green(0.2)} />
      </>
    );
  },
  chat: (r, g) => (
    <>
      <Pane x={70} y={42} w={122} h={40} r={14} glass={g} /><path d="M86 81 L84 93 L99 82 Z" fill="#151515" /><Line x={84} y={55} w={72 + r(20)} c={ink(0.65)} /><Line x={84} y={65} w={44 + r(20)} />
      <rect x="126" y="96" width="124" height="38" rx="14" fill={NEON} /><path d="M234 133 L238 146 L221 134 Z" fill={NEON} /><Line x={140} y={108} w={84} c="rgba(0,0,0,0.75)" /><Line x={140} y={118} w={48 + r(20)} c="rgba(0,0,0,0.4)" />
      <Pane x={70} y={144} w={50} h={22} r={11} glass={g} />{[0, 1, 2].map((i) => <circle key={i} cx={85 + i * 10} cy="155" r="2.6" fill={i === 1 ? NEON : ink(0.5)} />)}
    </>
  ),
  card: (r, g) => (
    <>
      <g transform="rotate(9 160 100)"><Pane x={88} y={42} w={154} h={96} r={12} glass={g} o={0.6} /></g>
      <g transform="rotate(-6 160 100)">
        <rect x="80" y="56" width="154" height="96" rx="12" fill={NEON} /><rect x="80" y="56" width="154" height="96" rx="12" fill={g} />
        <rect x="94" y="76" width="22" height="17" rx="4" fill="rgba(0,0,0,0.78)" /><path d="M94 84.5 H116 M105 76 V93" stroke={NEON} strokeWidth="0.9" />
        <path d="M122 79 q5 5.5 0 11 M127 76 q8 8.5 0 17" stroke="rgba(0,0,0,0.7)" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        {[0, 1, 2, 3].map((i) => <text key={i} x={94 + i * 33} y="120" fontSize="11" fontFamily="monospace" fontWeight="700" fill="rgba(0,0,0,0.85)">{i < 3 ? '••••' : 1000 + r(8999)}</text>)}
        <Line x={94} y={133} w={46} c="rgba(0,0,0,0.45)" /><circle cx="207" cy="135" r="8" fill="rgba(0,0,0,0.85)" /><circle cx="217" cy="135" r="8" fill="rgba(0,0,0,0.4)" />
      </g>
    </>
  ),
  shop: (_r, g) => (
    <>
      <Pane x={64} y={74} w={58} h={80} glass={g} o={0.75} /><path d="M80 74 V68 a13 13 0 0 1 26 0 V74" stroke={ink(0.4)} strokeWidth="2.4" fill="none" /><Line x={79} y={110} w={28} c={ink(0.35)} />
      <path d="M134 66 H216 L224 162 H126 Z" fill="#0B0B0B" stroke={ink(0.28)} strokeLinejoin="round" /><path d="M134 66 H216 L224 162 H126 Z" fill={g} />
      <path d="M154 78 V60 a21 21 0 0 1 42 0 V78" stroke={NEON} strokeWidth="3" fill="none" strokeLinecap="round" /><circle cx="154" cy="79" r="3" fill={NEON} /><circle cx="196" cy="79" r="3" fill={NEON} />
      <path d="M175 102 L181 114 L193 120 L181 126 L175 138 L169 126 L157 120 L169 114 Z" fill="#fff" />
      <g transform="rotate(14 244 84)"><path d="M232 62 H256 L262 72 V112 H226 V72 Z" fill={NEON} /><circle cx="244" cy="72" r="3" fill="#000" /><Line x={234} y={86} w={20} c="rgba(0,0,0,0.7)" /><Line x={234} y={95} w={13} c="rgba(0,0,0,0.4)" /></g>
    </>
  ),
  player: (r, g) => {
    const p = 50 + r(70);
    return (
      <>
        <Pane x={66} y={36} w={188} h={108} r={11} glass={g} /><circle cx="160" cy="82" r="31" fill={green(0.1)} /><circle cx="160" cy="82" r="22" fill={NEON} /><path d="M154 71.5 L170 82 L154 92.5 Z" fill="#000" stroke="#000" strokeWidth="2" strokeLinejoin="round" />
        <Line x={80} y={128} w={160} h={3} c={ink(0.18)} /><Line x={80} y={128} w={p} h={3} c={NEON} /><circle cx={80 + p} cy="129.5" r="4" fill="#fff" />
        {[0, 1, 2, 3].map((i) => <g key={i}><rect x={66 + i * 48.5} y="152" width="42" height="18" rx="4.5" fill={i === 0 ? green(0.18) : ink(0.06)} stroke={i === 0 ? NEON : ink(0.16)} strokeWidth="0.8" /><Line x={73 + i * 48.5} y={159.5} w={i === 0 ? 22 : 16 + r(10)} h={3} c={i === 0 ? NEON : ink(0.35)} /></g>)}
      </>
    );
  },
  growth: (r) => (
    <>
      {[0, 1, 2, 3].map((i) => <path key={i} d={`M62 ${54 + i * 32} H258`} stroke={ink(0.09)} strokeDasharray="2 4" />)}
      {[0, 1, 2, 3, 4, 5, 6, 7].map((i) => { const h = 10 + i * i * 1.5 + r(8); return <rect key={i} x={66 + i * 24.5} y={160 - h} width="14" height={h} rx="3" fill={ink(0.1 + i * 0.03)} />; })}
      <path d="M62 148 C130 146 190 128 244 50" stroke={green(0.22)} strokeWidth="11" fill="none" strokeLinecap="round" /><path d="M62 148 C130 146 190 128 244 50" stroke={NEON} strokeWidth="3.4" fill="none" strokeLinecap="round" />
      <path d="M227 52 L245 47 L248 66" stroke={NEON} strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  circle: (r) => {
    const turn = r(60) / 57;
    const at = [0, 1, 2, 3, 4, 5].map((i) => { const a = (i / 6) * Math.PI * 2 + turn; return [Math.round(160 + Math.cos(a) * 82), Math.round(100 + Math.sin(a) * 56)] as const; });
    return (
      <>
        <ellipse cx="160" cy="100" rx="82" ry="56" fill="none" stroke={ink(0.14)} /><ellipse cx="160" cy="100" rx="46" ry="32" fill={green(0.08)} />
        {at.map(([x, y], i) => <path key={i} d={`M160 100 L${x} ${y}`} stroke={i % 2 ? ink(0.16) : green(0.5)} strokeWidth="1.1" />)}
        {at.map(([x, y], i) => <Person key={i} x={x} y={y} on={i === 2} />)}<Person x={160} y={100} s={1.7} on />
      </>
    );
  },
  pages: (r, g) => (
    <>
      <g transform="rotate(-11 130 104)"><Pane x={88} y={46} w={84} h={112} glass={g} o={0.6} /></g><g transform="rotate(10 196 104)"><Pane x={150} y={46} w={84} h={112} glass={g} o={0.6} /></g>
      <Pane x={115} y={36} w={90} h={126} glass={g} /><Line x={127} y={50} w={44} h={6} c="#fff" /><Line x={127} y={62} w={28} h={3.5} c={NEON} />
      {[0, 1, 2, 3, 4].map((i) => <g key={i}><rect x="127" y={78 + i * 14.5} width="7" height="7" rx="2" fill={i < 3 ? NEON : 'none'} stroke={i < 3 ? NEON : ink(0.35)} strokeWidth="0.8" /><Line x={140} y={80 + i * 14.5} w={30 + r(22)} h={3.5} c={ink(i < 3 ? 0.55 : 0.25)} /></g>)}
    </>
  ),
  type: (_r, g) => (
    <>
      <Pane x={66} y={42} w={112} h={116} r={12} glass={g} /><path d="M82 130 L101 72 H107 L126 130 M89 111 H119" stroke="#fff" strokeWidth="8" fill="none" strokeLinejoin="round" />
      <circle cx="148" cy="116" r="12" stroke="#fff" strokeWidth="7" fill="none" /><path d="M161 101 V131" stroke="#fff" strokeWidth="7" />
      <rect x="188" y="42" width="66" height="55" rx="12" fill={NEON} /><path d="M188 97 L254 42 V85 a12 12 0 0 1 -12 12 Z" fill="rgba(0,0,0,0.22)" />
      <rect x="188" y="107" width="28" height="51" rx="9" fill="#fff" /><rect x="226" y="107" width="28" height="21" rx="7" fill="#1C1C1C" stroke={ink(0.22)} strokeWidth="0.8" /><rect x="226" y="137" width="28" height="21" rx="7" fill="#00A844" />
    </>
  ),
  icons: (r, g) => {
    const glyphs = ['M-7 -5 H-4 L-1 5 H6 L8 -2 H-3', 'M-7 -3 L0 -8 L7 -3 V7 H-7 Z', 'M0 -8 L2.3 -2.6 L8 -2 L3.6 1.8 L5 7.5 L0 4.5 L-5 7.5 L-3.6 1.8 L-8 -2 L-2.3 -2.6 Z', 'M-8 -5 H8 V5 H-8 Z M-8 -1 H8', 'M0 7 C-12 -1 -6 -9 0 -3 C6 -9 12 -1 0 7 Z', 'M-6 -2 H6 V7 H-6 Z M-3.5 -2 V-4 a3.5 3.5 0 0 1 7 0 V-2', 'M-8 1 L-1 -8 H8 V1 L0 8 Z M4 -4 h.1', 'M-7 7 V1 M-2 7 V-3 M3 7 V-1 M8 7 V-8'];
    const lit = r(8);
    return <>{glyphs.map((d, i) => { const x = 78 + (i % 4) * 43; const y = 57 + Math.floor(i / 4) * 47; return <g key={i}>{i === lit ? <rect x={x} y={y} width="36" height="40" rx="9" fill={NEON} /> : <Pane x={x} y={y} w={36} h={40} r={9} glass={g} />}<path d={d} transform={`translate(${x + 18} ${y + 20})`} stroke={i === lit ? '#000' : '#fff'} strokeWidth="1.9" fill="none" strokeLinecap="round" strokeLinejoin="round" /></g>; })}</>;
  },
  globe: (_r, g) => (
    <>
      <circle cx="160" cy="100" r="60" fill="#0B0B0B" stroke={ink(0.35)} /><circle cx="160" cy="100" r="60" fill={g} />
      <g stroke={ink(0.22)} fill="none"><ellipse cx="160" cy="100" rx="24" ry="60" /><ellipse cx="160" cy="100" rx="46" ry="60" /><path d="M100 100 H220 M108 70 H212 M108 130 H212" /></g>
      {([[92, 48, 'Aa', 0], [208, 66, 'Oʻ', 1], [96, 124, 'Яя', 0]] as const).map(([x, y, s, on]) => <g key={s}><rect x={x} y={y} width="36" height="25" rx="8" fill={on ? NEON : '#161616'} stroke={on ? NEON : ink(0.3)} strokeWidth="0.8" /><text x={x + 18} y={y + 17} textAnchor="middle" fontSize="13" fontWeight="700" fontFamily="var(--font-display), sans-serif" fill={on ? '#000' : '#fff'}>{s}</text></g>)}
    </>
  ),
  dashboard: (r, g) => (
    <>
      <Pane x={62} y={38} w={196} h={124} glass={g} /><rect x="62" y="38" width="34" height="124" rx="9" fill={ink(0.05)} />{[0, 1, 2, 3].map((i) => <rect key={i} x="73" y={52 + i * 18} width="12" height="9" rx="3" fill={i === 0 ? NEON : ink(0.25)} />)}
      {[0, 1, 2].map((i) => <g key={i}><rect x={106 + i * 49} y="50" width="43" height="28" rx="6" fill={ink(0.06)} /><Line x={112 + i * 49} y={57} w={14} h={3} /><Line x={112 + i * 49} y={65} w={20 + r(10)} h={6} c={i === 1 ? NEON : '#fff'} /></g>)}
      {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => { const h = 16 + r(20) + i * 3; return <rect key={i} x={107 + i * 16} y={152 - h} width="9" height={h} rx="2.5" fill={i === 8 ? NEON : ink(0.16 + i * 0.05)} />; })}
    </>
  ),
  crescent: (_r, g) => (
    <>
      <Pane x={84} y={34} w={72} h={132} glass={g} o={0.6} /><Pane x={166} y={34} w={72} h={132} glass={g} o={0.6} /><Pane x={117} y={26} w={86} h={148} r={12} glass={g} />
      <path d="M174 118 A34 34 0 1 1 174 62 A27 27 0 1 0 174 118 Z" fill={NEON} /><path d="M178 78 L181 86 L189.5 86.5 L183 92 L185 100 L178 95.5 L171 100 L173 92 L166.5 86.5 L175 86 Z" fill="#fff" /><Line x={135} y={142} w={50} h={5} c="#fff" /><Line x={146} y={153} w={28} h={3.5} />
    </>
  ),
  shield: (_r, g) => (
    <>
      <path d="M160 30 L216 52 V98 Q216 146 160 172 Q104 146 104 98 V52 Z" fill="#0B0B0B" stroke={ink(0.28)} /><path d="M160 30 L216 52 V98 Q216 146 160 172 Q104 146 104 98 V52 Z" fill={g} />
      <path d="M160 48 L200 64 V98 Q200 134 160 154 Q120 134 120 98 V64 Z" fill={green(0.12)} stroke={NEON} strokeWidth="2" /><path d="M142 101 L155 114 L180 86" stroke={NEON} strokeWidth="7" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
  phone: (_r, g) => (
    <>
      <Pane x={90} y={58} w={60} h={112} r={11} glass={g} o={0.6} /><Pane x={128} y={26} w={74} h={148} r={14} glass={g} /><rect x="152" y="32" width="26" height="5" rx="2.5" fill={ink(0.3)} /><rect x="138" y="46" width="54" height="42" rx="8" fill={NEON} />
      <Line x={138} y={96} w={40} h={5} c="#fff" /><Line x={138} y={106} w={54} h={3.5} /><Line x={138} y={113} w={34} h={3.5} /><rect x="138" y="144" width="54" height="16" rx="8" fill="none" stroke={NEON} />
      <path d="M204 112 L226 133 L215.5 134 L221 146 L215 148.5 L210 136.5 L204 143 Z" fill="#fff" stroke="#000" strokeWidth="1.4" strokeLinejoin="round" />
    </>
  ),
  brief: (_r, g) => (
    <>
      <path d="M140 66 V54 a8 8 0 0 1 8 -8 H172 a8 8 0 0 1 8 8 V66" stroke={ink(0.5)} strokeWidth="4" fill="none" /><Pane x={94} y={66} w={132} h={92} r={13} glass={g} /><path d="M94 100 Q160 128 226 100" stroke={ink(0.28)} strokeWidth="1.4" fill="none" /><rect x="149" y="104" width="22" height="17" rx="5" fill={NEON} />
      <path d="M240 44 L243 53 L252 56 L243 59 L240 68 L237 59 L228 56 L237 53 Z" fill={NEON} /><path d="M80 58 L82 64 L88 66 L82 68 L80 74 L78 68 L72 66 L78 64 Z" fill="#fff" />
    </>
  ),
  box: (_r, g) => (
    <>
      <path d="M160 34 L218 64 V128 L160 160 L102 128 V64 Z" fill="#0B0B0B" stroke={ink(0.3)} strokeLinejoin="round" /><path d="M160 34 L218 64 V128 L160 160 L102 128 V64 Z" fill={g} /><path d="M102 64 L160 96 L218 64 M160 96 V160" stroke={ink(0.3)} fill="none" strokeLinejoin="round" /><path d="M131 49 L189 80 V98" stroke={NEON} strokeWidth="3" fill="none" strokeLinejoin="round" />
      <circle cx="218" cy="140" r="19" fill={NEON} /><path d="M218 131 V147 M211 141 L218 148 L225 141" stroke="#000" strokeWidth="3.4" fill="none" strokeLinecap="round" strokeLinejoin="round" />
    </>
  ),
};

export const drawMotif = (m: Motif, r: Rand, glass: string): ReactNode => DRAW[m](r, glass);
