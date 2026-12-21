package com.example.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Architecture
import androidx.compose.material.icons.outlined.Hub
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.model.ComparisonEngineMode
import com.example.ui.theme.IdentikaThemeDefaults

@Composable
fun EngineModeToggle(
    selectedMode: ComparisonEngineMode,
    arcFaceAvailable: Boolean,
    onSelectMode: (ComparisonEngineMode) -> Unit,
    modifier: Modifier = Modifier
) {
    val extras = IdentikaThemeDefaults.colors
    val containerShape = RoundedCornerShape(14.dp)

    Surface(
        shape = containerShape,
        color = MaterialTheme.colorScheme.surfaceVariant,
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, extras.border, containerShape)
    ) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(4.dp),
            horizontalArrangement = Arrangement.spacedBy(4.dp)
        ) {
            EngineSegmentOption(
                label = stringResource(R.string.engine_arcface),
                icon = Icons.Outlined.Hub,
                selected = selectedMode == ComparisonEngineMode.ARCFACE,
                enabled = arcFaceAvailable,
                onClick = { onSelectMode(ComparisonEngineMode.ARCFACE) },
                testTag = "engine_toggle_arcface",
                modifier = Modifier.weight(1f)
            )
            EngineSegmentOption(
                label = stringResource(R.string.engine_geometry_hog),
                icon = Icons.Outlined.Architecture,
                selected = selectedMode == ComparisonEngineMode.GEOMETRY_HOG,
                enabled = true,
                onClick = { onSelectMode(ComparisonEngineMode.GEOMETRY_HOG) },
                testTag = "engine_toggle_hog",
                modifier = Modifier.weight(1f)
            )
        }
    }
}

@Composable
private fun EngineSegmentOption(
    label: String,
    icon: ImageVector,
    selected: Boolean,
    enabled: Boolean,
    onClick: () -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val shape = RoundedCornerShape(10.dp)
    val bg = if (selected) {
        MaterialTheme.colorScheme.surface
    } else {
        MaterialTheme.colorScheme.surfaceVariant
    }
    val fg = when {
        !enabled -> IdentikaThemeDefaults.colors.textTertiary
        selected -> MaterialTheme.colorScheme.primary
        else -> MaterialTheme.colorScheme.onSurfaceVariant
    }

    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .heightIn(min = 48.dp)
            .clip(shape)
            .background(bg)
            .then(
                if (selected) {
                    Modifier.border(1.dp, IdentikaThemeDefaults.colors.border, shape)
                } else Modifier
            )
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 8.dp)
            .testTag(testTag)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp)
        ) {
            Icon(
                imageVector = icon,
                contentDescription = null,
                tint = fg,
                modifier = Modifier.size(16.dp)
            )
            Text(
                text = label,
                style = MaterialTheme.typography.labelLarge.copy(
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium
                ),
                color = fg,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}
