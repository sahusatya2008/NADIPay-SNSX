package earth.snsx.nadi.ui.theme

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

val NadiInk = Color(0xFF07131F)
val NadiTeal = Color(0xFF2EE6C5)
val NadiDeep = Color(0xFF0F766E)
val NadiSaffron = Color(0xFFF7B955)
val NadiCream = Color(0xFFF7F5EF)
val NadiCard = Color(0xFFFFFFFF)
val NadiMuted = Color(0xFF5B6B7C)
val NadiLine = Color(0xFFE6E2D6)

val NadiAuroraTop = Color(0xFF07131F)
val NadiAuroraBottom = Color(0xFF0D2438)
val NadiHeroStart = Color(0xFF0C3A3B)
val NadiHeroMiddle = Color(0xFF102C46)
val NadiHeroEnd = Color(0xFF251D43)
val NadiGlowCyan = Color(0xFF2EE6C5)
val NadiGlowBlue = Color(0xFF5B8CFF)
val NadiGlowGold = Color(0xFFFFD58A)
val NadiGlassLight = Color(0xFFFFFFFF)

val NadiLightColors = lightColorScheme(
    primary = NadiDeep,
    secondary = NadiTeal,
    tertiary = NadiSaffron,
    background = NadiCream,
    surface = NadiCard,
    surfaceVariant = Color(0xFFF1EEE4),
    onPrimary = Color(0xFFFFFFFF),
    onSecondary = NadiInk,
    onSurface = NadiInk,
    onSurfaceVariant = NadiMuted,
    outline = NadiLine,
)

val NadiDarkColors = darkColorScheme(
    primary = NadiTeal,
    secondary = NadiDeep,
    tertiary = NadiSaffron,
    background = NadiInk,
    surface = Color(0xFF101B2C),
    surfaceVariant = Color(0xFF16233A),
    onPrimary = NadiInk,
    onSecondary = NadiInk,
    onSurface = Color(0xFFEFF4F8),
    onSurfaceVariant = Color(0xFF9FB0C3),
    outline = Color(0xFF26354C),
)
