// Scale the scene before shading. CSS sizing and camera projection stay in
// viewport units. Constrain unusual aspect ratios and GPU allocation limits.
export function drawingRatio(w,h,dpr,densityCap,maxDimension) {
  const long=Math.max(w,h), short=Math.min(w,h);
  const native=Math.max(1,Math.min(dpr,densityCap));
  if (densityCap < 2) {
    const budget = densityCap > 1 ? 1920*1080 : 1280*720;
    const scale = Math.min(native, Math.sqrt(budget/(w*h)));
    return Math.min(maxDimension/long, Math.max(1,scale));
  }
  // The renderer floors both dimensions. Avoid losing a row at fractional DPR.
  const qhd=short<=1 ? 1 : Math.min(4096/long,
    Math.max(2560/long,1440/short)*(1+Number.EPSILON));
  return Math.min(maxDimension/long,Math.max(native,qhd));
}

// Auto adjusts background work only. Reallocating MSAA and reflection targets
// in response to a slow frame can itself stall the next frame.
export function qualityTier(setting) {
  return setting === 'auto' ? 'high' : setting;
}

export function streamBudget(frameSeconds) {
  return Math.max(.35, Math.min(1, 17 - frameSeconds * 1000));
}
