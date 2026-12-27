package com.nulljosh.epiphany

import kotlin.math.max
import kotlin.math.min

enum class TradeSignal(val label: String) { Long("Long"), Hold("Hold"), Short("Short") }

// Long/Hold/Short from RSI + MACD + MA trend. Mirrors signal() in
// src/utils/indicators.js and Shared/Indicators.swift so every client agrees.
object Indicators {
    private fun sma(values: List<Double>, period: Int): Double? =
        if (period <= 0 || values.size < period) null else values.takeLast(period).sum() / period

    private fun emaSeries(values: List<Double>, period: Int): List<Double> {
        if (period <= 0 || values.size < period) return emptyList()
        val k = 2.0 / (period + 1)
        var prev = values.take(period).sum() / period
        val out = mutableListOf(prev)
        for (i in period until values.size) {
            prev = values[i] * k + prev * (1 - k)
            out.add(prev)
        }
        return out
    }

    fun rsi(values: List<Double>, period: Int = 14): Double? {
        if (values.size < period + 1) return null
        var gain = 0.0
        var loss = 0.0
        for (i in 1..period) {
            val d = values[i] - values[i - 1]
            if (d >= 0) gain += d else loss -= d
        }
        var avgGain = gain / period
        var avgLoss = loss / period
        for (i in period + 1 until values.size) {
            val d = values[i] - values[i - 1]
            avgGain = (avgGain * (period - 1) + max(d, 0.0)) / period
            avgLoss = (avgLoss * (period - 1) + max(-d, 0.0)) / period
        }
        if (avgLoss == 0.0) return 100.0
        return 100 - 100 / (1 + avgGain / avgLoss)
    }

    fun macdHistogram(values: List<Double>, fast: Int = 12, slow: Int = 26, signalPeriod: Int = 9): Double? {
        if (values.size < slow + signalPeriod) return null
        val fastSeries = emaSeries(values, fast)
        val slowSeries = emaSeries(values, slow)
        val offset = fastSeries.size - slowSeries.size
        val macdLine = slowSeries.mapIndexed { i, s -> fastSeries[i + offset] - s }
        return macdLine.last() - emaSeries(macdLine, signalPeriod).last()
    }

    fun signal(closes: List<Double>): TradeSignal? {
        if (closes.size < 35) return null
        var score = 0
        val r = rsi(closes)
        if (r != null) {
            if (r > 55) score += 1 else if (r < 45) score -= 1
        }
        val h = macdHistogram(closes)
        if (h != null) {
            if (h > 1e-6) score += 1 else if (h < -1e-6) score -= 1
        }
        val fast = sma(closes, 50)
        val slow = if (closes.size >= 200) sma(closes, 200) else sma(closes, min(100, closes.size - 1))
        if (fast != null && slow != null) {
            if (fast > slow) score += 1 else if (fast < slow) score -= 1
        }
        return if (score >= 2) TradeSignal.Long else if (score <= -2) TradeSignal.Short else TradeSignal.Hold
    }
}
