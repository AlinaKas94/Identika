package com.example.ui.theme

import android.app.Activity
import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import com.example.model.ThemeMode

@Immutable
data class IdentikaColors(
    val border: Color,
    val borderStrong: Color,
    val textTertiary: Color,
    val track: Color,
    val warningBg: Color,
    val warningText: Color,
    val errorSoft: Color,
    val success: Color,
    val isDark: Boolean
)

val LightIdentikaColors = IdentikaColors(
    border = LightBorder,
    borderStrong = LightBorderStrong,
    textTertiary = LightTextTertiary,
    track = LightTrack,
    warningBg = LightWarningBg,
    warningText = LightWarningText,
    errorSoft = LightErrorSoft,
    success = LightSuccess,
    isDark = false
)

val DarkIdentikaColors = IdentikaColors(
    border = DarkBorder,
    borderStrong = DarkBorderStrong,
    textTertiary = DarkTextTertiary,
    track = DarkTrack,
    warningBg = DarkWarningBg,
    warningText = DarkWarningText,
    errorSoft = DarkErrorSoft,
    success = DarkSuccess,
    isDark = true
)

val LocalIdentikaColors = staticCompositionLocalOf { LightIdentikaColors }

private val LightColorScheme = lightColorScheme(
    primary = LightIndigo,
    onPrimary = LightOnIndigo,
    primaryContainer = LightIndigoSoft,
    onPrimaryContainer = LightIndigo,
    secondary = LightTextSecondary,
    onSecondary = Color.White,
    secondaryContainer = LightSurfaceVariant,
    onSecondaryContainer = LightTextPrimary,
    background = LightBackground,
    onBackground = LightTextPrimary,
    surface = LightSurface,
    onSurface = LightTextPrimary,
    surfaceVariant = LightSurfaceVariant,
    onSurfaceVariant = LightTextSecondary,
    outline = LightBorder,
    outlineVariant = LightBorderStrong,
    error = LightError,
    onError = Color.White,
    errorContainer = LightErrorSoft,
    onErrorContainer = LightError
)

private val DarkColorScheme = darkColorScheme(
    primary = DarkIndigo,
    onPrimary = DarkOnIndigo,
    primaryContainer = DarkIndigoSoft,
    onPrimaryContainer = DarkIndigo,
    secondary = DarkTextSecondary,
    onSecondary = DarkBackground,
    secondaryContainer = DarkSurfaceVariant,
    onSecondaryContainer = DarkTextPrimary,
    background = DarkBackground,
    onBackground = DarkTextPrimary,
    surface = DarkSurface,
    onSurface = DarkTextPrimary,
    surfaceVariant = DarkSurfaceVariant,
    onSurfaceVariant = DarkTextSecondary,
    outline = DarkBorder,
    outlineVariant = DarkBorderStrong,
    error = DarkError,
    onError = DarkBackground,
    errorContainer = DarkErrorSoft,
    onErrorContainer = DarkError
)

private val AppShapes = Shapes(
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(20.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

@Composable
fun IdentikaTheme(
    themeMode: ThemeMode = ThemeMode.SYSTEM,
    content: @Composable () -> Unit
) {
    val isDark = when (themeMode) {
        ThemeMode.SYSTEM -> isSystemInDarkTheme()
        ThemeMode.LIGHT -> false
        ThemeMode.DARK -> true
    }

    val colorScheme = if (isDark) DarkColorScheme else LightColorScheme
    val extras = if (isDark) DarkIdentikaColors else LightIdentikaColors

    val view = LocalView.current
    if (!view.isInEditMode) {
        SideEffect {
            val window = (view.context as? Activity)?.window ?: return@SideEffect
            val controller = WindowCompat.getInsetsController(window, view)
            controller.isAppearanceLightStatusBars = !isDark
            controller.isAppearanceLightNavigationBars = !isDark
        }
    }

    CompositionLocalProvider(LocalIdentikaColors provides extras) {
        MaterialTheme(
            colorScheme = colorScheme,
            typography = AppTypography,
            shapes = AppShapes,
            content = content
        )
    }
}

object IdentikaThemeDefaults {
    val colors: IdentikaColors
        @Composable get() = LocalIdentikaColors.current
}
