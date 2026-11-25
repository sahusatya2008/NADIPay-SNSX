package earth.snsx.bank.ui.theme

import androidx.compose.material3.darkColorScheme
import androidx.compose.material3.lightColorScheme
import androidx.compose.ui.graphics.Color

val BankInk = Color(0xFF12172B)
val BankAccent = Color(0xFF6C7BD9)
val BankGold = Color(0xFFF2B33D)
val BankCream = Color(0xFFF6F4EE)
val BankCard = Color(0xFFFFFFFF)
val BankMuted = Color(0xFF5C6478)
val BankLine = Color(0xFFE4E0D2)
val BankPositive = Color(0xFF5BD6A0)
val BankNegative = Color(0xFFFF8A8A)

val BankLightColors = lightColorScheme(
    primary = BankAccent,
    secondary = BankGold,
    tertiary = BankAccent,
    background = BankCream,
    surface = BankCard,
    surfaceVariant = Color(0xFFF2EFE6),
    onPrimary = Color(0xFFFFFFFF),
    onSecondary = BankInk,
    onSurface = BankInk,
    onSurfaceVariant = BankMuted,
    outline = BankLine,
)

val BankDarkColors = darkColorScheme(
    primary = BankAccent,
    secondary = BankGold,
    tertiary = BankAccent,
    background = BankInk,
    surface = Color(0xFF181F38),
    surfaceVariant = Color(0xFF212948),
    onPrimary = Color(0xFFFFFFFF),
    onSecondary = BankInk,
    onSurface = Color(0xFFEAF0FA),
    onSurfaceVariant = Color(0xFFB6BFD4),
    outline = Color(0xFF2C3557),
)
