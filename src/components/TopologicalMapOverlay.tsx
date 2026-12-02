import {
  DEFAULT_TERRAIN_ZONES,
  TerrainObstructionZone,
} from '../utils/topologicalTerrain';

interface TopologicalMapOverlayProps {
  visible: boolean;
  zones?: TerrainObstructionZone[];
}

export function TopologicalMapOverlay({
  visible,
  zones = DEFAULT_TERRAIN_ZONES,
}: TopologicalMapOverlayProps) {
  if (!visible) return null;

  return (
    <g
      className="pointer-events-none"
      aria-label="Topological physical signal obstruction layer"
    >
      <defs>
        <pattern
          id="coopVegPattern"
          width="14"
          height="14"
          patternUnits="userSpaceOnUse"
        >
          <circle cx="4" cy="4" r="1.4" fill="rgba(16, 185, 129, 0.28)" />
          <circle cx="11" cy="10" r="1.7" fill="rgba(52, 211, 153, 0.22)" />
          <circle cx="10" cy="3" r="1.1" fill="rgba(16, 185, 129, 0.2)" />
        </pattern>
        <radialGradient id="coopHillGrad" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="rgba(217, 119, 6, 0.24)" />
          <stop offset="65%" stopColor="rgba(180, 83, 9, 0.14)" />
          <stop offset="100%" stopColor="rgba(120, 53, 15, 0.04)" />
        </radialGradient>
        <radialGradient id="coopVegGrad" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="rgba(5, 150, 105, 0.22)" />
          <stop offset="70%" stopColor="rgba(16, 185, 129, 0.12)" />
          <stop offset="100%" stopColor="rgba(6, 78, 59, 0.03)" />
        </radialGradient>
      </defs>

      {zones.map((zone) => {
        const isHill = zone.kind === 'HILL';
        const strokeColor = isHill ? '#f59e0b' : '#10b981';
        const textColor = isHill ? '#fcd34d' : '#6ee7b7';
        const fillGrad = isHill ? 'url(#coopHillGrad)' : 'url(#coopVegGrad)';

        return (
          <g
            key={zone.id}
            transform={`translate(${zone.cx}, ${zone.cy}) rotate(${zone.rotationDeg})`}
          >
            {/* Outer terrain perimeter */}
            <ellipse
              cx={0}
              cy={0}
              rx={zone.rx * 1.12}
              ry={zone.ry * 1.12}
              fill="none"
              stroke={strokeColor}
              strokeOpacity={0.28}
              strokeWidth={1}
              strokeDasharray={isHill ? '5 4' : '2 4'}
            />
            {/* Main obstruction body */}
            <ellipse
              cx={0}
              cy={0}
              rx={zone.rx}
              ry={zone.ry}
              fill={fillGrad}
              stroke={strokeColor}
              strokeOpacity={0.55}
              strokeWidth={1.3}
            />
            {/* Foliage stipple overlay for dense vegetation */}
            {!isHill && (
              <ellipse
                cx={0}
                cy={0}
                rx={zone.rx * 0.94}
                ry={zone.ry * 0.94}
                fill="url(#coopVegPattern)"
              />
            )}
            {/* Inner elevation contour rings */}
            <ellipse
              cx={0}
              cy={0}
              rx={zone.rx * 0.68}
              ry={zone.ry * 0.68}
              fill="none"
              stroke={strokeColor}
              strokeOpacity={isHill ? 0.52 : 0.34}
              strokeWidth={1.1}
            />
            <ellipse
              cx={0}
              cy={0}
              rx={zone.rx * 0.36}
              ry={zone.ry * 0.36}
              fill="none"
              stroke={strokeColor}
              strokeOpacity={isHill ? 0.68 : 0.42}
              strokeWidth={1.1}
            />

            {/* Unrotated label at zone center */}
            <g transform={`rotate(${-zone.rotationDeg})`}>
              <text
                x={0}
                y={-3}
                textAnchor="middle"
                fill={textColor}
                fontSize="9.5"
                fontWeight="700"
              >
                {zone.name}
              </text>
              <text
                x={0}
                y={9}
                textAnchor="middle"
                fill={textColor}
                fillOpacity={0.85}
                fontSize="8.5"
                fontFamily="JetBrains Mono, monospace"
              >
                {zone.densityLabel} · +{zone.latencyPenaltyMs}ms
              </text>
            </g>
          </g>
        );
      })}
    </g>
  );
}
