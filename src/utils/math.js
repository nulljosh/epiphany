// Normal CDF approximation
export const nCDF = x => {
  const s = x < 0 ? -1 : 1;
  const a = Math.abs(x) / 1.414;
  const t = 1 / (1 + 0.3275911 * a);
  return 0.5 * (1 + s * (1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-a * a)));
};

// Fibonacci extensions calculator
export const calcFibTargets = (spot, low52, high52) => {
  const range = high52 - low52;
  return {
    fib236: spot + range * 0.236,
    fib382: spot + range * 0.382,
    fib500: spot + range * 0.5,
    fib618: spot + range * 0.618,
    fib786: spot + range * 0.786,
    fib100: spot + range * 1.0,
    fib1272: spot + range * 1.272,
    fib1618: spot + range * 1.618,
  };
};

// Format price for display
export const formatPrice = p => {
  const abs = Math.abs(p);
  const sign = p < 0 ? '-' : '';
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}K`;
  if (abs >= 100)  return `${sign}${abs.toFixed(0)}`;
  if (abs >= 10)   return `${sign}${abs.toFixed(2)}`;
  return `${sign}${abs.toFixed(4)}`;
};
