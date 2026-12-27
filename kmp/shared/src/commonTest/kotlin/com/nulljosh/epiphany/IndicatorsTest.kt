package com.nulljosh.epiphany

import kotlin.math.pow
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

// Same series and answers as tests/indicators.test.js.
class IndicatorsTest {
    private val rising = List(60) { 100 * 1.01.pow(it) }
    private val falling = List(60) { 160.0 - it }

    @Test
    fun longOnAStrongUptrend() = assertEquals(TradeSignal.Long, Indicators.signal(rising))

    @Test
    fun shortOnAStrongDowntrend() = assertEquals(TradeSignal.Short, Indicators.signal(falling))

    @Test
    fun nothingWithoutEnoughData() = assertNull(Indicators.signal(listOf(1.0, 2.0, 3.0)))

    @Test
    fun rsiIsOneHundredWithNoLosses() = assertEquals(100.0, Indicators.rsi(rising))
}
