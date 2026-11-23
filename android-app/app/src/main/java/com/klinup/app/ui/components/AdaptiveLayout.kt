package com.klinup.app.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.platform.LocalConfiguration

enum class AppWindowWidthClass {
    COMPACT,
    MEDIUM,
    EXPANDED
}

@Immutable
data class AdaptiveInfo(
    val widthClass: AppWindowWidthClass = AppWindowWidthClass.COMPACT,
    val widthDp: Int = 360,
    val heightDp: Int = 800
) {
    val isTablet: Boolean get() = widthClass != AppWindowWidthClass.COMPACT
    val isExpanded: Boolean get() = widthClass == AppWindowWidthClass.EXPANDED
    val isLandscape: Boolean get() = widthDp > heightDp
}

val LocalAdaptiveInfo = compositionLocalOf { AdaptiveInfo() }

@Composable
fun rememberAdaptiveInfo(): AdaptiveInfo {
    val config = LocalConfiguration.current
    val widthDp = config.screenWidthDp
    val heightDp = config.screenHeightDp
    return remember(widthDp, heightDp) {
        val widthClass = when {
            widthDp >= 840 -> AppWindowWidthClass.EXPANDED
            widthDp >= 600 -> AppWindowWidthClass.MEDIUM
            else -> AppWindowWidthClass.COMPACT
        }
        AdaptiveInfo(
            widthClass = widthClass,
            widthDp = widthDp,
            heightDp = heightDp
        )
    }
}
