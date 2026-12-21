package com.example.ui.components

import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.animateIntAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.scaleIn
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.Tune
import androidx.compose.material.icons.rounded.ErrorOutline
import androidx.compose.material.icons.rounded.PersonOutline
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.zIndex
import com.example.R
import com.example.model.ComparisonResult
import com.example.model.PersonPhoto
import com.example.model.PersonStatus
import com.example.ui.theme.ScoreDisplayStyle
import com.example.ui.theme.IdentikaThemeDefaults

@Composable
fun PortraitPairView(
    first: PersonPhoto?,
    second: PersonPhoto?,
    result: ComparisonResult?,
    onAddFirst: () -> Unit,
    onAddSecond: () -> Unit,
    onEditPerson: (PersonPhoto) -> Unit,
    modifier: Modifier = Modifier
) {
    val showGauge = result != null ||
        (first?.status == PersonStatus.Analyzing && second != null) ||
        (second?.status == PersonStatus.Analyzing && first != null)

    Box(
        modifier = modifier.fillMaxWidth(),
        contentAlignment = Alignment.Center
    ) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.Top
        ) {
            PortraitSlotCard(
                person = first,
                placeholderLabel = stringResource(R.string.empty_slot_first),
                onEmptyClick = onAddFirst,
                onPersonClick = onEditPerson,
                testTag = "portrait_slot_first",
                modifier = Modifier.weight(1f)
            )
            PortraitSlotCard(
                person = second,
                placeholderLabel = stringResource(R.string.empty_slot_second),
                onEmptyClick = onAddSecond,
                onPersonClick = onEditPerson,
                testTag = "portrait_slot_second",
                modifier = Modifier.weight(1f)
            )
        }

        // Overlapping central similarity ring badge
        AnimatedVisibility(
            visible = showGauge,
            enter = fadeIn(tween(220)) + scaleIn(
                initialScale = 0.8f,
                animationSpec = spring(stiffness = Spring.StiffnessMediumLow)
            ),
            modifier = Modifier
                .align(Alignment.Center)
                .padding(bottom = 26.dp)
                .zIndex(2f)
        ) {
            SimilarityRingBadge(
                scorePercent = result?.overallPercent,
                isLoading = result == null
            )
        }
    }
}

@Composable
private fun PortraitSlotCard(
    person: PersonPhoto?,
    placeholderLabel: String,
    onEmptyClick: () -> Unit,
    onPersonClick: (PersonPhoto) -> Unit,
    testTag: String,
    modifier: Modifier = Modifier
) {
    val extras = IdentikaThemeDefaults.colors
    val shape = RoundedCornerShape(20.dp)

    Column(
        modifier = modifier,
        horizontalAlignment = Alignment.CenterHorizontally
    ) {
        if (person == null) {
            val borderColor = extras.borderStrong
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(4f / 5f)
                    .clip(shape)
                    .background(MaterialTheme.colorScheme.surface)
                    .clickable(onClick = onEmptyClick)
                    .testTag(testTag),
                contentAlignment = Alignment.Center
            ) {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    drawRoundRect(
                        color = borderColor,
                        cornerRadius = CornerRadius(20.dp.toPx(), 20.dp.toPx()),
                        style = Stroke(
                            width = 1.5.dp.toPx(),
                            pathEffect = PathEffect.dashPathEffect(
                                floatArrayOf(8.dp.toPx(), 6.dp.toPx()),
                                0f
                            )
                        )
                    )
                }
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(16.dp)
                ) {
                    Box(
                        modifier = Modifier
                            .size(52.dp)
                            .clip(CircleShape)
                            .background(MaterialTheme.colorScheme.primaryContainer),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.AddPhotoAlternate,
                            contentDescription = placeholderLabel,
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(24.dp)
                        )
                    }
                    Text(
                        text = placeholderLabel,
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = stringResource(R.string.empty_slot_tap),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                }
            }
            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = " ",
                style = MaterialTheme.typography.labelLarge
            )
        } else {
            val bitmap = person.croppedPortrait
            val imageBitmap = remember(bitmap) { bitmap?.asImageBitmap() }
            val cd = stringResource(R.string.cd_portrait, person.label)

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .aspectRatio(4f / 5f)
                    .clip(shape)
                    .background(MaterialTheme.colorScheme.surfaceVariant)
                    .border(1.dp, extras.border, shape)
                    .clickable { onPersonClick(person) }
                    .semantics { contentDescription = cd }
                    .testTag(testTag)
            ) {
                if (imageBitmap != null) {
                    Image(
                        bitmap = imageBitmap,
                        contentDescription = cd,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                } else {
                    Box(
                        modifier = Modifier.fillMaxSize(),
                        contentAlignment = Alignment.Center
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.PersonOutline,
                            contentDescription = null,
                            tint = extras.textTertiary,
                            modifier = Modifier.size(44.dp)
                        )
                    }
                }

                // Analyzing overlay
                if (person.status == PersonStatus.Analyzing) {
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(MaterialTheme.colorScheme.surface.copy(alpha = 0.65f)),
                        contentAlignment = Alignment.Center
                    ) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(28.dp),
                            strokeWidth = 2.5.dp,
                            color = MaterialTheme.colorScheme.primary
                        )
                    }
                }

                // No face / decode error subtle status pill
                if (person.status == PersonStatus.NoFaceFound || person.status == PersonStatus.DecodeError) {
                    Surface(
                        color = MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.94f),
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .padding(8.dp)
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(4.dp),
                            modifier = Modifier.padding(horizontal = 8.dp, vertical = 5.dp)
                        ) {
                            Icon(
                                imageVector = Icons.Rounded.ErrorOutline,
                                contentDescription = null,
                                tint = MaterialTheme.colorScheme.error,
                                modifier = Modifier.size(14.dp)
                            )
                            Text(
                                text = stringResource(
                                    if (person.status == PersonStatus.NoFaceFound) {
                                        R.string.status_no_face
                                    } else {
                                        R.string.status_error_decode
                                    }
                                ),
                                style = MaterialTheme.typography.labelSmall,
                                color = MaterialTheme.colorScheme.error,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                } else if (person.status == PersonStatus.Ready) {
                    // Subtle crop hint chip in top-end corner
                    Surface(
                        color = MaterialTheme.colorScheme.surface.copy(alpha = 0.82f),
                        shape = CircleShape,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .padding(8.dp)
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Tune,
                            contentDescription = stringResource(R.string.action_adjust_crop),
                            tint = MaterialTheme.colorScheme.onSurface,
                            modifier = Modifier
                                .padding(6.dp)
                                .size(14.dp)
                        )
                    }
                }
            }

            Spacer(modifier = Modifier.height(10.dp))
            Text(
                text = person.label,
                style = MaterialTheme.typography.titleSmall.copy(fontWeight = FontWeight.SemiBold),
                color = MaterialTheme.colorScheme.onSurface,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun SimilarityRingBadge(
    scorePercent: Int?,
    isLoading: Boolean
) {
    val extras = IdentikaThemeDefaults.colors
    val targetPercent = scorePercent ?: 0
    val animatedPercent by animateIntAsState(
        targetValue = targetPercent,
        animationSpec = spring(stiffness = Spring.StiffnessLow),
        label = "similarity_percent"
    )
    val animatedSweep by animateFloatAsState(
        targetValue = (targetPercent / 100f) * 360f,
        animationSpec = spring(stiffness = Spring.StiffnessLow),
        label = "similarity_sweep"
    )
    val primaryColor = MaterialTheme.colorScheme.primary
    val trackColor = extras.track
    val badgeCd = stringResource(R.string.cd_similarity_score, targetPercent)

    Surface(
        shape = CircleShape,
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 2.dp,
        shadowElevation = 6.dp,
        modifier = Modifier
            .size(92.dp)
            .border(1.dp, extras.border, CircleShape)
            .semantics {
                if (scorePercent != null) contentDescription = badgeCd
            }
            .testTag("similarity_score_badge")
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .padding(7.dp)
        ) {
            if (isLoading) {
                CircularProgressIndicator(
                    modifier = Modifier.size(44.dp),
                    strokeWidth = 3.dp,
                    color = primaryColor,
                    trackColor = trackColor
                )
            } else {
                Canvas(modifier = Modifier.fillMaxSize()) {
                    val stroke = Stroke(width = 6.dp.toPx(), cap = StrokeCap.Round)
                    drawCircle(color = trackColor, style = stroke)
                    drawArc(
                        color = primaryColor,
                        startAngle = -90f,
                        sweepAngle = animatedSweep,
                        useCenter = false,
                        style = stroke
                    )
                }
                Row(
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.Center
                ) {
                    Text(
                        text = "$animatedPercent",
                        style = ScoreDisplayStyle,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Text(
                        text = "%",
                        style = MaterialTheme.typography.labelMedium.copy(fontWeight = FontWeight.Bold),
                        color = primaryColor,
                        modifier = Modifier.padding(bottom = 5.dp, start = 1.dp)
                    )
                }
            }
        }
    }
}
