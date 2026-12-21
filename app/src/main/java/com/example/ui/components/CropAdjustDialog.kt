package com.example.ui.components

import android.graphics.Bitmap
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.gestures.detectTransformGestures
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AutoFixHigh
import androidx.compose.material.icons.outlined.DeleteOutline
import androidx.compose.material.icons.outlined.Image
import androidx.compose.material.icons.rounded.Close
import androidx.compose.material3.Button
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.example.R
import com.example.engine.ImageDecoderUtil
import com.example.model.CropAdjustment
import com.example.model.PersonPhoto
import com.example.ui.theme.IdentikaThemeDefaults
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

@Composable
fun CropAdjustDialog(
    person: PersonPhoto,
    sourceBitmap: Bitmap?,
    onDismiss: () -> Unit,
    onSave: (CropAdjustment, String) -> Unit,
    onReplace: () -> Unit,
    onRemove: () -> Unit
) {
    val extras = IdentikaThemeDefaults.colors
    var adjustment by remember(person.id) { mutableStateOf(person.adjustment) }
    var labelText by remember(person.id) { mutableStateOf(person.label) }
    var basePreviewBitmap by remember(person.id) { mutableStateOf<Bitmap?>(null) }
    var frameSize by remember { mutableStateOf(IntSize(1, 1)) }

    // Render ONE base portrait bitmap when source arrives; gestures use zero-allocation GPU transforms
    LaunchedEffect(person.id, sourceBitmap, person.autoCropRectNorm) {
        val src = sourceBitmap ?: return@LaunchedEffect
        val base = person.autoCropRectNorm ?: return@LaunchedEffect
        basePreviewBitmap = withContext(Dispatchers.Default) {
            ImageDecoderUtil.renderCroppedPortrait(src, base, CropAdjustment())
        }
    }

    val isLiveTransformReady = basePreviewBitmap != null
    val displayedBitmap = basePreviewBitmap ?: person.croppedPortrait
    val previewImage = remember(displayedBitmap) { displayedBitmap?.asImageBitmap() }

    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            shape = RoundedCornerShape(24.dp),
            color = MaterialTheme.colorScheme.surface,
            modifier = Modifier
                .padding(horizontal = 20.dp, vertical = 24.dp)
                .widthIn(max = 440.dp)
                .fillMaxWidth()
                .border(1.dp, extras.border, RoundedCornerShape(24.dp))
        ) {
            Column(
                modifier = Modifier
                    .verticalScroll(rememberScrollState())
                    .padding(20.dp),
                horizontalAlignment = Alignment.CenterHorizontally
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    Text(
                        text = stringResource(R.string.photo_options_title),
                        style = MaterialTheme.typography.titleMedium,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    IconButton(
                        onClick = onDismiss,
                        modifier = Modifier.testTag("crop_dialog_close_button")
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.Close,
                            contentDescription = stringResource(R.string.action_cancel),
                            tint = MaterialTheme.colorScheme.onSurfaceVariant
                        )
                    }
                }

                Spacer(modifier = Modifier.height(8.dp))

                // Interactive 4:5 portrait crop frame
                val shape = RoundedCornerShape(20.dp)
                Box(
                    modifier = Modifier
                        .fillMaxWidth(0.72f)
                        .aspectRatio(4f / 5f)
                        .clip(shape)
                        .background(MaterialTheme.colorScheme.surfaceVariant)
                        .border(1.5.dp, MaterialTheme.colorScheme.primary.copy(alpha = 0.55f), shape)
                        .onSizeChanged { frameSize = it }
                        .pointerInput(person.id) {
                            detectTransformGestures { _, pan, zoom, _ ->
                                val nextScale = (adjustment.scale * zoom).coerceIn(1.0f, 3.0f)
                                val maxOffset = ((nextScale - 1f) / (2f * nextScale)).coerceAtLeast(0f)
                                val dx = if (frameSize.width > 0) {
                                    pan.x / frameSize.width.toFloat() / nextScale
                                } else 0f
                                val dy = if (frameSize.height > 0) {
                                    pan.y / frameSize.height.toFloat() / nextScale
                                } else 0f
                                adjustment = CropAdjustment(
                                    scale = nextScale,
                                    offsetX = (adjustment.offsetX + dx).coerceIn(-maxOffset, maxOffset),
                                    offsetY = (adjustment.offsetY + dy).coerceIn(-maxOffset, maxOffset)
                                )
                            }
                        }
                        .testTag("crop_adjust_canvas")
                ) {
                    if (previewImage != null) {
                        Image(
                            bitmap = previewImage,
                            contentDescription = stringResource(R.string.cd_portrait, labelText),
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxSize()
                                .graphicsLayer {
                                    if (isLiveTransformReady) {
                                        scaleX = adjustment.scale
                                        scaleY = adjustment.scale
                                        translationX = adjustment.offsetX * frameSize.width * adjustment.scale
                                        translationY = adjustment.offsetY * frameSize.height * adjustment.scale
                                    }
                                }
                        )
                    }
                }

                Spacer(modifier = Modifier.height(10.dp))
                Text(
                    text = stringResource(R.string.crop_dialog_hint),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    textAlign = TextAlign.Center
                )

                Spacer(modifier = Modifier.height(10.dp))

                TextButton(
                    onClick = { adjustment = CropAdjustment() },
                    enabled = !adjustment.isDefault,
                    modifier = Modifier.testTag("crop_auto_reset_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.AutoFixHigh,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(text = stringResource(R.string.action_auto_crop))
                }

                Spacer(modifier = Modifier.height(6.dp))

                OutlinedTextField(
                    value = labelText,
                    onValueChange = { labelText = it.take(24) },
                    label = { Text(stringResource(R.string.label_input_hint)) },
                    singleLine = true,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .testTag("person_label_input")
                )

                Spacer(modifier = Modifier.height(16.dp))
                HorizontalDivider(color = extras.border)
                Spacer(modifier = Modifier.height(12.dp))

                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    OutlinedButton(
                        onClick = onReplace,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .weight(1f)
                            .testTag("replace_photo_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.Image,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = stringResource(R.string.action_replace_photo),
                            maxLines = 1
                        )
                    }
                    OutlinedButton(
                        onClick = onRemove,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .weight(1f)
                            .testTag("remove_photo_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.DeleteOutline,
                            contentDescription = null,
                            tint = MaterialTheme.colorScheme.error,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = stringResource(R.string.action_remove_photo),
                            color = MaterialTheme.colorScheme.error,
                            maxLines = 1
                        )
                    }
                }

                Spacer(modifier = Modifier.height(12.dp))

                Button(
                    onClick = { onSave(adjustment, labelText) },
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(50.dp)
                        .testTag("crop_save_button")
                ) {
                    Text(text = stringResource(R.string.action_done))
                }
            }
        }
    }
}
