// Practice trades only for now (owner answer, issue 251). Real orders stay off unless
// EPIPHANY_ALLOW_LIVE_TRADES is set to 'true'.
export const liveTradingAllowed = () => process.env.EPIPHANY_ALLOW_LIVE_TRADES === 'true';
