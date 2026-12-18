/**
 * Mutual information: binned (histogram) estimate and KSG k-NN (Chebyshev) estimate.
 * KNN matches sklearn.feature_selection.mutual_info_regression continuous–continuous path.
 */
(function (global) {
  "use strict";

  function mean(arr) {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += arr[i];
    return s / arr.length;
  }

  function stdSample(arr) {
    if (arr.length < 2) return 1;
    const m = mean(arr);
    let s = 0;
    for (let i = 0; i < arr.length; i++) {
      const d = arr[i] - m;
      s += d * d;
    }
    return Math.sqrt(s / (arr.length - 1)) || 1;
  }

  /**
   * Digamma ψ(x) for x > 0 (recurrence + asymptotic expansion; Abramowitz & Stegun 6.3.18).
   */
  function digamma(x) {
    if (!isFinite(x) || x <= 0) return NaN;
    let r = 0;
    let t = x;
    while (t < 6) {
      r -= 1 / t;
      t += 1;
    }
    const inv = 1 / t;
    const inv2 = inv * inv;
    r += Math.log(t) - 0.5 * inv;
    r -= inv2 / 12;
    r += (inv2 * inv2) / 120;
    r -= (inv2 * inv2 * inv2) / 252;
    return r;
  }

  function pearsonR(x, y) {
    const n = x.length;
    if (n < 2) return 0;
    const mx = mean(x);
    const my = mean(y);
    let num = 0;
    let denx = 0;
    let deny = 0;
    for (let i = 0; i < n; i++) {
      const dx = x[i] - mx;
      const dy = y[i] - my;
      num += dx * dy;
      denx += dx * dx;
      deny += dy * dy;
    }
    const d = Math.sqrt(denx * deny);
    return d === 0 ? 0 : num / d;
  }

  /** @returns {{ bits: number, nats: number } | null} */
  function mutualInformationBinned(x, y, binWidthX, binWidthY) {
    const n = x.length;
    if (n < 1 || binWidthX <= 0 || binWidthY <= 0) return null;

    let xmin = Math.min.apply(null, x);
    let xmax = Math.max.apply(null, x);
    let ymin = Math.min.apply(null, y);
    let ymax = Math.max.apply(null, y);

    const spanX = xmax - xmin;
    const spanY = ymax - ymin;
    const padX = spanX > 0 ? spanX * 0.02 : 0.02;
    const padY = spanY > 0 ? spanY * 0.02 : 0.02;
    xmin -= padX;
    xmax += padX;
    ymin -= padY;
    ymax += padY;

    const rangeX = xmax - xmin;
    const rangeY = ymax - ymin;

    const nBinsX = Math.max(1, Math.ceil(rangeX / binWidthX));
    const nBinsY = Math.max(1, Math.ceil(rangeY / binWidthY));

    const joint = new Float64Array(nBinsX * nBinsY);
    const marginX = new Float64Array(nBinsX);
    const marginY = new Float64Array(nBinsY);

    for (let i = 0; i < n; i++) {
      let ix = Math.floor((x[i] - xmin) / binWidthX);
      let iy = Math.floor((y[i] - ymin) / binWidthY);
      if (ix < 0) ix = 0;
      if (iy < 0) iy = 0;
      if (ix >= nBinsX) ix = nBinsX - 1;
      if (iy >= nBinsY) iy = nBinsY - 1;
      const j = ix + iy * nBinsX;
      joint[j] += 1;
      marginX[ix] += 1;
      marginY[iy] += 1;
    }

    function entropyFromCounts(counts, total) {
      let h = 0;
      for (let i = 0; i < counts.length; i++) {
        const c = counts[i];
        if (c <= 0) continue;
        const p = c / total;
        h -= p * Math.log(p);
      }
      return h;
    }

    const hXY = entropyFromCounts(joint, n);
    const hX = entropyFromCounts(marginX, n);
    const hY = entropyFromCounts(marginY, n);
    const miNats = hX + hY - hXY;
    const miBits = miNats / Math.LN2;

    return { bits: miBits, nats: miNats };
  }

  /** k-th smallest Chebyshev distance among all points (index 0 is self, distance 0). */
  function kthChebyshevDist(xs, ys, i, k) {
    const N = xs.length;
    const d = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      d[j] = Math.max(Math.abs(xs[i] - xs[j]), Math.abs(ys[i] - ys[j]));
    }
    d.sort(function (a, b) {
      return a - b;
    });
    return d[k];
  }

  /**
   * KSG mutual information (Kraskov et al.; Chebyshev / L∞ metric on standardized data).
   * Aligns with sklearn's continuous–continuous MI (mutual_info_regression path).
   */
  function mutualInformationKSG(x, y, k) {
    const N = x.length;
    if (N < k + 1) {
      return null;
    }

    const mx = mean(x);
    const my = mean(y);
    const sx = stdSample(x);
    const sy = stdSample(y);

    const xs = new Float64Array(N);
    const ys = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      xs[i] = (x[i] - mx) / sx;
      ys[i] = (y[i] - my) / sy;
    }

    let sumPsi = 0;
    for (let i = 0; i < N; i++) {
      const radius = kthChebyshevDist(xs, ys, i, k);
      let nx = 0;
      let ny = 0;
      for (let j = 0; j < N; j++) {
        if (j === i) continue;
        if (Math.abs(xs[j] - xs[i]) <= radius) nx++;
        if (Math.abs(ys[j] - ys[i]) <= radius) ny++;
      }
      sumPsi += digamma(nx + 1) + digamma(ny + 1);
    }

    const miNats = digamma(k) + digamma(N) - sumPsi / N;
    return { bits: miNats / Math.LN2, nats: miNats };
  }

  global.MutualInformationMath = {
    mean: mean,
    stdSample: stdSample,
    pearsonR: pearsonR,
    digamma: digamma,
    mutualInformationBinned: mutualInformationBinned,
    mutualInformationKSG: mutualInformationKSG,
  };
})(typeof window !== "undefined" ? window : globalThis);
