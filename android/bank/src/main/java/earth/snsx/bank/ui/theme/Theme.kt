package earth.snsx.bank.ui.theme

import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable

@Composable
fun SnsxBankTheme(
    darkTheme: Boolean = true,
    content: @Composable () -> Unit,
) {
    MaterialTheme(
        colorScheme = if (darkTheme) BankDarkColors else BankLightColors,
        typography = BankTypography,
        content = content,
    )
}
