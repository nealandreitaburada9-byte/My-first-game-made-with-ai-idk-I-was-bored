import React, { useEffect, useRef } from 'react';
import { VesselBlueprint } from '../types/naval';
import { drawBlueprintThumbnail } from '../utils/vesselRenderer';

interface BlueprintPreviewProps {
  blueprint: VesselBlueprint;
  width?: number;
  height?: number;
  className?: string;
}

export const BlueprintPreview: React.FC<BlueprintPreviewProps> = ({
  blueprint,
  width = 320,
  height = 130,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (canvasRef.current) {
      drawBlueprintThumbnail(canvasRef.current, blueprint);
    }
  }, [blueprint]);

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      className={`w-full h-auto rounded-lg border border-slate-800/80 block ${className}`}
    />
  );
};
