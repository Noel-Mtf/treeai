package hu.treeai.android.ui

import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Shapes
import androidx.compose.material3.Typography
import androidx.compose.material3.lightColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/** A TreeAI színvilága (ugyanaz, mint a desktop appé). */
object Pal {
    val bg = Color(0xFFF6F3EC)
    val surface = Color(0xFFFFFDF9)
    val surface2 = Color(0xFFF2EEE4)
    val border = Color(0xFFE2DCCF)
    val text = Color(0xFF292821)
    val textSoft = Color(0xFF4C4A40)
    val muted = Color(0xFF7D786B)
    val accent = Color(0xFF4F7C64)
    val accentStrong = Color(0xFF3C6550)
    val accentSoft = Color(0xFFE2EEE6)
    val danger = Color(0xFFA94B3A)
    val amber = Color(0xFF9A6B2F)
    val white = Color(0xFFFFFFFF)
}

private val scheme = lightColorScheme(
    primary = Pal.accent,
    onPrimary = Color.White,
    primaryContainer = Pal.accentSoft,
    onPrimaryContainer = Pal.accentStrong,
    secondary = Pal.accentStrong,
    onSecondary = Color.White,
    secondaryContainer = Pal.accentSoft,
    onSecondaryContainer = Pal.accentStrong,
    background = Pal.bg,
    onBackground = Pal.text,
    surface = Pal.surface,
    onSurface = Pal.text,
    surfaceVariant = Pal.surface2,
    onSurfaceVariant = Pal.textSoft,
    outline = Pal.border,
    outlineVariant = Pal.border,
    error = Pal.danger,
    onError = Color.White,
    surfaceContainer = Pal.surface,
    surfaceContainerHigh = Pal.surface,
    surfaceContainerHighest = Pal.surface2,
    surfaceContainerLow = Pal.surface,
    surfaceContainerLowest = Pal.surface
)

private val typography = Typography(
    bodyLarge = TextStyle(fontSize = 15.sp, lineHeight = 22.sp, color = Pal.text),
    bodyMedium = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, color = Pal.text),
    bodySmall = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, color = Pal.muted),
    titleMedium = TextStyle(fontSize = 16.sp, lineHeight = 22.sp, fontWeight = FontWeight.SemiBold, color = Pal.text),
    titleSmall = TextStyle(fontSize = 14.sp, lineHeight = 20.sp, fontWeight = FontWeight.SemiBold, color = Pal.text),
    labelMedium = TextStyle(fontSize = 12.sp, lineHeight = 16.sp, fontWeight = FontWeight.Medium, color = Pal.textSoft),
    labelSmall = TextStyle(fontSize = 11.sp, lineHeight = 14.sp, color = Pal.muted)
)

private val shapes = Shapes(
    extraSmall = RoundedCornerShape(6.dp),
    small = RoundedCornerShape(10.dp),
    medium = RoundedCornerShape(14.dp),
    large = RoundedCornerShape(18.dp),
    extraLarge = RoundedCornerShape(24.dp)
)

@Composable
fun TreeAITheme(content: @Composable () -> Unit) {
    MaterialTheme(colorScheme = scheme, typography = typography, shapes = shapes, content = content)
}
