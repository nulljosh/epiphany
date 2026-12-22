"""Menu bar app checks. No IB Gateway, no network, no AppKit.

    uv run --with ib_async python3 -m unittest discover -s tests/py
"""
import importlib.util, json, math, os, tempfile, unittest
from datetime import datetime, timezone
from types import SimpleNamespace as NS
from unittest import mock

spec = importlib.util.spec_from_file_location("menubar", os.path.join(os.path.dirname(__file__), "..", "..", "scripts", "menubar.py"))
mb = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mb)


def pos(sym, pnl, cost=100.0, qty=1):
    return NS(contract=NS(symbol=sym), unrealizedPNL=pnl, averageCost=cost, position=qty)


class Base(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        d = self.dir.name
        patches = [mock.patch.object(mb, k, os.path.join(d, f)) for k, f in
                   (("TREND", "trend.json"), ("STATE", "state.json"), ("PAUSED", "paused"), ("LOG", "log.txt"))]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.dir.cleanup)

    def write(self, path, text):
        with open(path, "w") as f:
            f.write(text)


class Json(Base):
    def test_missing_corrupt_and_wrong_type_read_as_default(self):
        self.assertEqual(mb.read_json(mb.STATE, {}), {})
        self.write(mb.STATE, '{"high": 1')
        self.assertEqual(mb.read_json(mb.STATE, {}), {})
        self.write(mb.STATE, "[1, 2]")
        self.assertEqual(mb.read_json(mb.STATE, {}), {})

    def test_write_is_atomic_and_round_trips(self):
        mb.write_json(mb.STATE, {"high": 2})
        self.assertEqual(mb.read_json(mb.STATE, {}), {"high": 2})
        self.assertFalse(os.path.exists(mb.STATE + ".tmp"))

    def test_num(self):
        for bad in (None, "x", math.nan, math.inf):
            self.assertEqual(mb.num(bad), 0.0)
        self.assertEqual(mb.num("1.5"), 1.5)


ST = {"start": {"date": "2026-10-01"}}


class Summarize(Base):
    def run_with_spy(self, port, spy, mst=None):
        with mock.patch.object(mb, "sp500", return_value=spy):
            return mb.summarize(port, ST, mst or {})

    def test_verdict_text_per_band(self):
        port = [pos("XLE", 0.61, cost=100), pos("DIA", -0.40, cost=100)]  # holdings +0.105%
        for spy, text, v, bar in ((0.0, "Matching the market", "even", "Even +0.10%"), (-0.01, "Beating the market", "up", "Beating 1.10%"), (0.02, "Trailing the market", "down", "Trailing 1.90%")):
            title, rows, got = self.run_with_spy(port, spy)
            self.assertEqual((rows[0][0], got, title), (text, v, bar))

    def test_why_rows_beating_and_trailing(self):
        port = [pos("XLE", 0.61, cost=100), pos("DIA", -0.40, cost=100), pos("SPY", 0.12, cost=100)]
        _, rows, _ = self.run_with_spy(port, -0.0002)
        self.assertEqual(rows[1][0], "Holdings +0.11% vs S&P 500 \u22120.02% since Oct 1")
        self.assertEqual(rows[2][0], "XLE leads, up 0.61%")
        _, rows, v = self.run_with_spy(port, 0.02)
        self.assertEqual(v, "down")
        self.assertEqual(rows[2][0], "DIA drags, down 0.40%")

    def test_trend_sleeve_stays_out_of_the_scoreboard(self):
        # $100k of SSO bought minutes ago must not drown the day old Double 7s buys: the score ignores it.
        port = [pos("XLE", 0.61, cost=100), pos("SSO", 0.0, cost=100000), pos("BIL", 0.0, cost=100000)]
        title, rows, v = self.run_with_spy(port, 0.0)
        self.assertEqual((title, v), ("Beating 0.61%", "up"))

    def test_sold_positions_stay_in_the_score(self):
        st = {**ST, "orders": [
            {"symbol": "XLE", "side": "buy", "qty": 10, "status": "Filled", "fill": 50.0},
            {"symbol": "XLE", "side": "sell", "qty": 10, "status": "Filled", "fill": 60.0},  # +100 on 500
            {"symbol": "X", "side": "buy", "qty": 1, "status": "Filled", "fill": 100.0},  # still held, live numbers win
            {"symbol": "SSO", "side": "buy", "qty": 5, "status": "Filled", "fill": 70.0},
            {"symbol": "SSO", "side": "sell", "qty": 5, "status": "Filled", "fill": 99.0},  # Trend sleeve stays out
            {"symbol": "Q", "side": "sell", "qty": 1, "status": "PreSubmitted", "fill": 0.0}]}
        with mock.patch.object(mb, "sp500", return_value=0.0):
            _, rows, _ = mb.summarize([pos("X", 0.0, cost=100.0)], st, {})
        self.assertIn("Holdings +16.67%", rows[1][0])  # (0 + 100) / (100 + 500)
        self.assertEqual(mb.closed("garbage", set()), (0, 0))

    def test_no_holdings(self):
        title, rows, v = self.run_with_spy([], 0.05)
        self.assertEqual((title, v, rows[0][0]), ("+0.00%", None, "No trades yet"))
        self.assertTrue(all(not t for t, _ in rows[1:3]))

    def test_yahoo_failure_hides_comparison(self):
        with mock.patch.object(mb, "yahoo", side_effect=OSError):
            title, rows, v = mb.summarize([pos("X", 1)], ST, {})
        self.assertIsNone(v)
        self.assertEqual(rows[0][0], "Market data unavailable")
        self.assertTrue(all(not t for t, _ in rows[1:3]))

    def test_garbage_never_raises(self):
        # NaN P&L before market data, zero cost basis, broken state, junk dates.
        for st in ({}, {"start": "oops"}, {"start": {"date": "nope"}}):
            title, rows, _ = mb.summarize([pos("X", math.nan, cost=0)], st, {})
            self.assertEqual(title, "+0.00%")
            self.assertEqual(len(rows), 4)

    def test_sp500_parses_spark(self):
        day = lambda d: datetime(2026, 9, d, 13, 30, tzinfo=timezone.utc).timestamp()
        bars = lambda a, b: {"timestamp": [day(1), day(2)], "close": [a, b]}
        with mock.patch.object(mb, "yahoo", return_value={"SPY": bars(100, 110)}):
            self.assertAlmostEqual(mb.sp500(datetime(2026, 9, 2, 10, 0)), 0.10)
        # Today's bar blanked after the close: the live price wins, not yesterday's close (read +0.00%).
        with mock.patch.object(mb, "yahoo", return_value={"SPY": bars(100, None) | {"fulldayPrice": 105}}):
            self.assertAlmostEqual(mb.sp500(datetime(2026, 9, 2, 10, 0)), 0.05)
        # Measured from our own fill, not the night before: 105 now against a 102.5 entry is +2.44%, not +5%.
        with mock.patch.object(mb, "yahoo", return_value={"SPY": bars(100, None) | {"fulldayPrice": 105}}):
            self.assertAlmostEqual(mb.sp500(datetime(2026, 9, 2, 10, 0), 102.5), 105 / 102.5 - 1)

    def test_verdict_bands(self):
        self.assertEqual(mb.verdict(0.012, 0.005), "up")
        self.assertEqual(mb.verdict(0.0017, 0.0020), "even")  # trailing by a hair is a tie
        self.assertEqual(mb.verdict(0.0060, 0.0050), "even")  # ahead by a hair too
        self.assertEqual(mb.verdict(-0.01, 0.002), "down")

    def test_trend_row_with_and_without_state(self):
        self.assertEqual(self.run_with_spy([pos("X", 1)], 0.0)[1][3][0], "")
        self.assertEqual(self.run_with_spy([pos("X", 1)], 0.0, {"holdings": {"SSO": 10}})[1][3][0], "Trend 2x: holding 2x S&P")
        self.assertEqual(self.run_with_spy([pos("X", 1)], 0.0, {"holdings": {"BIL": 10}})[1][3][0], "Trend 2x: in T-bills, S&P below its 200-day")
        # No holdings in the main account still shows what Trend 2x holds.
        self.assertEqual(self.run_with_spy([], 0.0, {"holdings": {"SSO": 1}})[1][3][0], "Trend 2x: holding 2x S&P")

    def test_trend_state_garbage_never_raises(self):
        for bad in ({"start": "x"}, {"holdings": 3}, {"holdings": {}}, {}):
            self.assertIsNone(mb.trend_row(bad))

    def test_gateway_off_is_idle_not_an_error(self):
        with mock.patch.object(mb, "gateway_up", return_value=False):
            self.assertEqual(mb.snapshot()[0], "Training")

    def test_gateway_up_but_not_logged_in(self):
        with mock.patch.object(mb, "gateway_up", return_value=True), mock.patch.object(mb, "IB") as ib:
            ib.return_value.connect.side_effect = ConnectionRefusedError
            ib.return_value.isConnected.return_value = False
            self.assertEqual(mb.snapshot()[0], "!")


class LivePnl(unittest.TestCase):
    def test_text_and_nothing_before_real_data(self):
        self.assertEqual(mb.day_pnl(1234.5), " +1,234.50 today")
        self.assertEqual(mb.day_pnl(-3.2), " \u22123.20 today")
        for none_yet in (None, math.nan, math.inf, 1.7976931348623157e308):
            self.assertEqual(mb.day_pnl(none_yet), "")

    def test_stream_subscribes_to_the_account_and_stays_open(self):
        with mock.patch.object(mb, "IB") as ib:
            ib.return_value.managedAccounts.return_value = ["DU1"]
            got, pnl = mb.stream_pnl()
        got.reqPnL.assert_called_once_with("DU1")
        self.assertIs(pnl, got.reqPnL.return_value)
        got.disconnect.assert_not_called()

    def test_failed_stream_closes_its_connection(self):
        with mock.patch.object(mb, "IB") as ib:
            ib.return_value.managedAccounts.return_value = []
            with self.assertRaises(IndexError):
                mb.stream_pnl()
        ib.return_value.disconnect.assert_called_once()


class SingleInstance(Base):
    def test_second_copy_exits_before_touching_the_ui(self):
        import fcntl, sys
        os.makedirs(os.path.join(self.dir.name, "tradingview"))
        with mock.patch.object(mb, "ROOT", self.dir.name), mock.patch.object(sys, "argv", ["menubar.py"]):
            held = open(os.path.join(self.dir.name, "tradingview", "menubar.lock"), "w")
            fcntl.flock(held, fcntl.LOCK_EX | fcntl.LOCK_NB)
            self.assertIsNone(mb.main())  # would raise ImportError on rumps if it got past the lock
            held.close()

    def test_hide_gateway_without_gateway_is_a_no_op(self):
        with mock.patch.object(mb.subprocess, "run", return_value=NS(stdout="")):
            self.assertIsNone(mb.hide_gateway())


class Watchlist(unittest.TestCase):
    def test_line_formats_and_tolerates_missing(self):
        self.assertEqual(mb.watch_line("PLTR", (190.04, 0.016)), "PLTR  190.04  +1.60%")
        self.assertEqual(mb.watch_line("DIS", (101.36, -0.0337)), "DIS  101.36  −3.37%")
        self.assertEqual(mb.watch_line("CADUSD=X", (0.7031, 0.0003)), "CADUSD=X  0.7031  +0.03%")
        self.assertEqual(mb.watch_line("SPCX", None), "SPCX  —")

    def test_quotes_batches_and_skips_empty(self):
        calls = []
        def fake(path):
            calls.append(path)
            return {"PLTR": {"fulldayPrice": 190.04, "fulldayChangePercent": 1.6}, "BAD": {"fulldayPrice": None}}
        with mock.patch.object(mb, "yahoo", fake):
            q = mb.watch_quotes(mb.WATCH)
        self.assertEqual(len(calls), 2)  # 36 symbols, 20 per call
        self.assertAlmostEqual(q["PLTR"][1], 0.016)
        self.assertNotIn("BAD", q)



class CryptoPaper(unittest.TestCase):
    def step(self, st, btc, up, day="d1", spy=500.0):
        with mock.patch.object(mb, "btc_above", return_value=up):
            return mb.crypto_step(st, btc, spy, day)

    def test_buys_when_above_sells_when_below_and_holds_within_a_day(self):
        st = self.step({}, 100.0, True)
        self.assertAlmostEqual(st["qty"], 10.0)  # all $1,000 in at 100
        self.assertEqual(self.step(st, 50.0, False, day="d1")["qty"], 10.0)  # same day: no second decision
        st = self.step(st, 200.0, False, day="d2")
        self.assertEqual((st["qty"], st["cash"]), (0.0, 2000.0))

    def test_row_compares_with_btc_and_the_sp500(self):
        st = self.step({}, 100.0, True)
        text, n = mb.crypto_row(st, 110.0, 500.0)  # +10% paper, +10% BTC, S&P flat
        self.assertIn("+10.00% vs BTC +10.00% vs S&P +0.00%", text)
        self.assertEqual(n, 1)


class CarryPaper(unittest.TestCase):
    def test_starts_after_the_latest_payment_then_compounds_new_ones(self):
        st = mb.carry_step({}, [(1, 0.0001), (2, 0.0001)])
        self.assertAlmostEqual(st["eq"], 998.0)  # opening cost, no back-pay
        st = mb.carry_step(st, [(2, 0.0001), (3, 0.001), (4, -0.0005)])  # 2 already counted
        self.assertAlmostEqual(st["eq"], 998.0 * 1.001 * 0.9995)
        self.assertEqual(st["last"], 4)

    def test_combined_row_averages_both_sleeves_against_the_sp500(self):
        text, n = mb.combined_row(1100.0, 1000.0, 0.0)  # trend +10%, carry flat: +5% together
        self.assertIn("Carry +0.00%, both +5.00% vs S&P +0.00%", text)
        self.assertEqual(n, 1)


class BlendPaper(unittest.TestCase):
    def test_calm_assets_get_more_weight_and_risk_is_capped(self):
        calm, wild = [0.001, -0.001] * 30, [0.02, -0.02] * 30
        w = mb.blend_weights([wild, calm, calm])
        self.assertGreater(w[1], w[0] * 5)  # inverse vol: the 20x calmer asset gets far more
        self.assertAlmostEqual(sum(w), 1.0)  # calm enough: fully invested
        self.assertLess(sum(mb.blend_weights([wild, wild, wild])), 0.6)  # a wild mix is scaled into cash to hold the risk target

    def test_first_tick_opens_and_pays_the_cost_then_tracks_prices(self):
        days = [1_700_000_000 + 86400 * i for i in range(70)]
        wiggle = lambda base, amp: [base * (1 + amp * (-1) ** i) for i in range(70)]
        data = {s: {"timestamp": days, "close": wiggle(100.0, a), "fulldayPrice": 100.0} for s, a in zip(mb.BLEND, (0.02, 0.005, 0.005))}
        st = mb.blend_step({}, data, "2026-10-03")
        self.assertLess(st["eq"], mb.SLEEVE)  # 10 bps on the weights it just bought
        self.assertEqual(st["reb"], "2026-10-03")
        data = {s: {**d, "fulldayPrice": 110.0} for s, d in data.items()}  # everything +10%
        st = mb.blend_step(st, data, "2026-10-04")  # no rebalance yet
        self.assertGreater(st["eq"], mb.SLEEVE * 0.999)
        self.assertAlmostEqual(st["eq"] / mb.SLEEVE - 1, sum(st["w"]) * 0.10 - 0.001 * sum(st["w"]), places=2)
        self.assertIn("Blend", mb.blend_row(st)[0])


class SpyAt(unittest.TestCase):
    def test_picks_the_last_bar_at_or_before_the_fill(self):
        t0 = datetime(2026, 10, 1, 10, 27).astimezone().timestamp()
        data = {"chart": {"result": [{"timestamp": [t0 - 600, t0 - 300, t0 + 300], "indicators": {"quote": [{"close": [1.0, 2.0, 3.0]}]}}]}}
        with mock.patch.object(mb, "yahoo", return_value=data):
            self.assertEqual(mb.spy_at(datetime(2026, 10, 1, 10, 27)), 2.0)

    def test_yahoo_down_is_none_not_a_crash(self):
        with mock.patch.object(mb, "yahoo", side_effect=OSError):
            self.assertIsNone(mb.spy_at(datetime(2026, 10, 1, 10, 27)))


class GatewayWindow(unittest.TestCase):
    def test_window_is_weekday_afternoon_new_york(self):
        from zoneinfo import ZoneInfo
        ny = lambda d, h, m: datetime(2026, 10, d, h, m, tzinfo=ZoneInfo("America/New_York"))
        self.assertTrue(mb.in_window(ny(5, 15, 30)))   # Monday 3:30pm
        self.assertFalse(mb.in_window(ny(5, 9, 0)))    # login in the morning opens nothing
        self.assertFalse(mb.in_window(ny(5, 16, 15)))
        self.assertFalse(mb.in_window(ny(3, 15, 45)))  # Saturday

if __name__ == "__main__":
    unittest.main()


class Names(unittest.TestCase):
    def test_every_name_the_app_calls_exists(self):
        # refresh() only runs inside AppKit, so the unit tests never execute it; a deleted helper crashed the live app.
        import ast, builtins
        tree = ast.parse(open(spec.origin).read())
        defined = {n.name for n in ast.walk(tree) if isinstance(n, (ast.FunctionDef, ast.ClassDef))} | set(dir(builtins)) | set(vars(mb)) | {a.asname or a.name for n in ast.walk(tree) if isinstance(n, (ast.Import, ast.ImportFrom)) for a in n.names}
        called = {n.func.id for n in ast.walk(tree) if isinstance(n, ast.Call) and isinstance(n.func, ast.Name)}
        self.assertEqual(called - defined, set())
