package com.example.ui.components

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.selection.SelectionContainer
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.example.R
import com.example.model.ComparisonEngineMode
import com.example.model.ComparisonResult
import com.example.model.TraitCategory
import com.example.model.TraitScore
import com.example.ui.theme.IdentikaThemeDefaults
import com.example.ui.theme.ScoreCompactStyle
import kotlinx.coroutines.delay

@Composable
fun TraitBreakdownCard(
    result: ComparisonResult,
    onCopyText: () -> Unit,
    modifier: Modifier = Modifier
) {
    val extras = IdentikaThemeDefaults.colors
    val cardShape = RoundedCornerShape(20.dp)
    var copiedRecently by remember(result.pairKey, result.engineMode) { mutableStateOf(false) }

    LaunchedEffect(copiedRecently) {
        if (copiedRecently) {
            delay(1600L)
            copiedRecently = false
        }
    }

    val copyButtonCd = stringResource(R.string.copy_traits_cd)

    Surface(
        shape = cardShape,
        color = MaterialTheme.colorScheme.surface,
        modifier = modifier
            .fillMaxWidth()
            .border(1.dp, extras.border, cardShape)
    ) {
        Column(modifier = Modifier.padding(20.dp)) {
            SelectionContainer {
                Column {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(
                                text = result.verdict,
                                style = MaterialTheme.typography.titleMedium,
                                color = MaterialTheme.colorScheme.onSurface
                            )
                            Spacer(modifier = Modifier.height(2.dp))
                            Text(
                                text = stringResource(
                                    if (result.engineMode == ComparisonEngineMode.ARCFACE) {
                                        R.string.section_traits_arcface_note
                                    } else {
                                        R.string.section_traits
                                    }
                                ),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                        Surface(
                            shape = RoundedCornerShape(999.dp),
                            color = MaterialTheme.colorScheme.primaryContainer
                        ) {
                            Text(
                                text = "${result.overallPercent}%",
                                style = ScoreCompactStyle.copy(fontWeight = FontWeight.Bold),
                                color = MaterialTheme.colorScheme.primary,
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 6.dp)
                            )
                        }
                    }

                    if (result.hasPoseWarning) {
                        Spacer(modifier = Modifier.height(14.dp))
                        Surface(
                            shape = RoundedCornerShape(12.dp),
                            color = extras.warningBg,
                            modifier = Modifier.fillMaxWidth()
                        ) {
                            Row(
                                verticalAlignment = Alignment.Top,
                                horizontalArrangement = Arrangement.spacedBy(8.dp),
                                modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Outlined.Info,
                                    contentDescription = null,
                                    tint = extras.warningText,
                                    modifier = Modifier
                                        .padding(top = 1.dp)
                                        .size(16.dp)
                                )
                                Text(
                                    text = stringResource(R.string.warning_pose_angle),
                                    style = MaterialTheme.typography.bodySmall,
                                    color = extras.warningText
                                )
                            }
                        }
                    }

                    Spacer(modifier = Modifier.height(18.dp))

                    Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                        result.traits.forEach { trait ->
                            TraitProgressRow(trait = trait)
                        }
                    }

                    Spacer(modifier = Modifier.height(16.dp))
                    HorizontalDivider(color = extras.border, thickness = 1.dp)
                    Spacer(modifier = Modifier.height(12.dp))

                    Text(
                        text = result.summary,
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }

            Spacer(modifier = Modifier.height(12.dp))

            // Kept outside SelectionContainer so taps never compete with text selection handles
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.End,
                verticalAlignment = Alignment.CenterVertically
            ) {
                val pillShape = RoundedCornerShape(999.dp)
                val pillBg = if (copiedRecently) {
                    MaterialTheme.colorScheme.primaryContainer
                } else {
                    MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
                }
                val pillBorder = if (copiedRecently) {
                    MaterialTheme.colorScheme.primary.copy(alpha = 0.35f)
                } else {
                    extras.border
                }
                val pillFg = if (copiedRecently) {
                    MaterialTheme.colorScheme.primary
                } else {
                    MaterialTheme.colorScheme.onSurfaceVariant
                }

                Surface(
                    onClick = {
                        onCopyText()
                        copiedRecently = true
                    },
                    shape = pillShape,
                    color = pillBg,
                    modifier = Modifier
                        .border(1.dp, pillBorder, pillShape)
                        .semantics { contentDescription = copyButtonCd }
                        .testTag("copy_traits_text_button")
                ) {
                    AnimatedContent(
                        targetState = copiedRecently,
                        transitionSpec = { fadeIn() togetherWith fadeOut() },
                        label = "copy_traits_state",
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp)
                    ) { isCopied ->
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp)
                        ) {
                            Icon(
                                imageVector = if (isCopied) Icons.Rounded.Check else Icons.Outlined.ContentCopy,
                                contentDescription = null,
                                tint = pillFg,
                                modifier = Modifier.size(16.dp)
                            )
                            Text(
                                text = stringResource(
                                    if (isCopied) R.string.action_copy_traits_done
                                    else R.string.action_copy_traits_text
                                ),
                                style = MaterialTheme.typography.labelMedium.copy(
                                    fontWeight = FontWeight.Medium
                                ),
                                color = pillFg
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TraitProgressRow(trait: TraitScore) {
    val extras = IdentikaThemeDefaults.colors
    val animatedFraction by animateFloatAsState(
        targetValue = (trait.scorePercent / 100f).coerceIn(0f, 1f),
        animationSpec = spring(stiffness = Spring.StiffnessLow),
        label = "trait_progress_${trait.category.name}"
    )

    val labelRes = when (trait.category) {
        TraitCategory.FACE_SHAPE -> R.string.trait_face_shape
        TraitCategory.EYES_BROWS -> R.string.trait_eyes_brows
        TraitCategory.NOSE -> R.string.trait_nose
        TraitCategory.LIPS -> R.string.trait_lips
        TraitCategory.JAW -> R.string.trait_jaw
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically
        ) {
            Text(
                text = stringResource(labelRes),
                style = MaterialTheme.typography.titleSmall,
                color = MaterialTheme.colorScheme.onSurface
            )
            Text(
                text = "${trait.scorePercent}%",
                style = ScoreCompactStyle,
                color = MaterialTheme.colorScheme.primary
            )
        }
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(CircleShape)
                .background(extras.track)
        ) {
            Box(
                modifier = Modifier
                    .fillMaxWidth(animatedFraction)
                    .height(6.dp)
                    .clip(CircleShape)
                    .background(MaterialTheme.colorScheme.primary)
            )
        }
        Text(
            text = trait.description,
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant
        )
    }
}
