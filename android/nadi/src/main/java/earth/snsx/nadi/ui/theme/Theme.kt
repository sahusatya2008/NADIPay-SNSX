package earth.snsx.nadi.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable

@Composable
fun NadiTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) NadiDarkColors else NadiLightColors,
        typography = NadiTypography,
        content = content,
    )
}
