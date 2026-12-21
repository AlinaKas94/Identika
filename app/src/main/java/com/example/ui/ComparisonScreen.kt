package com.example.ui

import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.foundation.Image
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddPhotoAlternate
import androidx.compose.material.icons.outlined.BrightnessAuto
import androidx.compose.material.icons.outlined.ContentCopy
import androidx.compose.material.icons.outlined.DarkMode
import androidx.compose.material.icons.outlined.DeleteSweep
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.LightMode
import androidx.compose.material.icons.outlined.ViewCarousel
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.QuestionMark
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import com.example.R
import com.example.model.PersonStatus
import com.example.model.ThemeMode
import com.example.ui.components.AboutInfoDialog
import com.example.ui.components.CardPreviewSheet
import com.example.ui.components.CropAdjustDialog
import com.example.ui.components.EngineModeToggle
import com.example.ui.components.PairSwitcherStrip
import com.example.ui.components.PortraitPairView
import com.example.ui.components.TraitBreakdownCard
import com.example.ui.theme.IdentikaThemeDefaults
import com.example.viewmodel.ComparisonViewModel
import com.example.viewmodel.UiEvent

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ComparisonScreen(viewModel: ComparisonViewModel) {
    val state by viewModel.uiState.collectAsStateWithLifecycle()
    val previewBitmap by viewModel.previewCardBitmap.collectAsStateWithLifecycle()
    val editingSourceBitmap by viewModel.editingSourceBitmap.collectAsStateWithLifecycle()
    val snackbarHostState = remember { SnackbarHostState() }

    var replaceTargetId by remember { mutableStateOf<String?>(null) }
    var showInfoDialog by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        viewModel.events.collect { event ->
            when (event) {
                is UiEvent.ShowMessage -> {
                    snackbarHostState.currentSnackbarData?.dismiss()
                    snackbarHostState.showSnackbar(event.message)
                }
            }
        }
    }

    val multiPhotoPicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickMultipleVisualMedia(maxItems = 8)
    ) { uris ->
        if (uris.isNotEmpty()) viewModel.addPhotos(uris)
    }

    val singleReplacePicker = rememberLauncherForActivityResult(
        contract = ActivityResultContracts.PickVisualMedia()
    ) { uri ->
        val targetId = replaceTargetId
        if (uri != null && targetId != null) {
            viewModel.replacePhoto(targetId, uri)
        }
        replaceTargetId = null
    }

    val launchAddPhotos: () -> Unit = {
        multiPhotoPicker.launch(
            PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
        )
    }

    val hasResult = state.activeResult != null

    Scaffold(
        modifier = Modifier.fillMaxSize(),
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets.safeDrawing,
        snackbarHost = { SnackbarHost(snackbarHostState) },
        topBar = {
            TopAppBar(
                colors = TopAppBarDefaults.topAppBarColors(
                    containerColor = MaterialTheme.colorScheme.background,
                    titleContentColor = MaterialTheme.colorScheme.onBackground
                ),
                title = {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        Image(
                            painter = painterResource(id = R.drawable.identika_emblem_1797708924064),
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .size(30.dp)
                                .clip(RoundedCornerShape(8.dp))
                        )
                        Text(
                            text = stringResource(R.string.app_name),
                            style = MaterialTheme.typography.titleLarge
                        )
                    }
                },
                actions = {
                    if (state.persons.isNotEmpty()) {
                        IconButton(
                            onClick = { viewModel.clearAll() },
                            modifier = Modifier.testTag("clear_all_button")
                        ) {
                            Icon(
                                imageVector = Icons.Outlined.DeleteSweep,
                                contentDescription = stringResource(R.string.action_clear_all),
                                tint = MaterialTheme.colorScheme.onSurfaceVariant
                            )
                        }
                    }
                    IconButton(
                        onClick = { viewModel.cycleThemeMode() },
                        modifier = Modifier.testTag("theme_toggle_button")
                    ) {
                        val icon = when (state.themeMode) {
                            ThemeMode.LIGHT -> Icons.Outlined.LightMode
                            ThemeMode.DARK -> Icons.Outlined.DarkMode
                            ThemeMode.SYSTEM -> Icons.Outlined.BrightnessAuto
                        }
                        Icon(
                            imageVector = icon,
                            contentDescription = stringResource(R.string.theme_switch_cd),
                            tint = MaterialTheme.colorScheme.onSurface
                        )
                    }
                    // Refined circular '?' button opening technical & embedding info modal
                    IconButton(
                        onClick = { showInfoDialog = true },
                        modifier = Modifier
                            .padding(end = 4.dp)
                            .testTag("help_info_button")
                    ) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(34.dp)
                                .clip(CircleShape)
                                .border(
                                    1.2.dp,
                                    MaterialTheme.colorScheme.primary.copy(alpha = 0.35f),
                                    CircleShape
                                )
                        ) {
                            Surface(
                                shape = CircleShape,
                                color = MaterialTheme.colorScheme.primaryContainer,
                                modifier = Modifier.fillMaxSize()
                            ) {
                                Box(contentAlignment = Alignment.Center) {
                                    Icon(
                                        imageVector = Icons.Rounded.QuestionMark,
                                        contentDescription = stringResource(R.string.info_button_cd),
                                        tint = MaterialTheme.colorScheme.primary,
                                        modifier = Modifier.size(18.dp)
                                    )
                                }
                            }
                        }
                    }
                }
            )
        },
        bottomBar = {
            AnimatedVisibility(
                visible = hasResult,
                enter = fadeIn(),
                exit = fadeOut()
            ) {
                ExportActionBar(
                    isExporting = state.isExporting,
                    onCopy = { viewModel.copyCardToClipboard() },
                    onSave = { viewModel.saveCardToGallery() },
                    onPreview = { viewModel.openCardPreview() }
                )
            }
        }
    ) { innerPadding ->
        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
        ) {
            val isWide = maxWidth >= 720.dp

            if (isWide) {
                Row(
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(horizontal = 24.dp, vertical = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(24.dp),
                    verticalAlignment = Alignment.Top
                ) {
                    Column(
                        modifier = Modifier
                            .weight(1.08f)
                            .verticalScroll(rememberScrollState()),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        PortraitPairView(
                            first = state.activeFirst,
                            second = state.activeSecond,
                            result = state.activeResult,
                            onAddFirst = launchAddPhotos,
                            onAddSecond = launchAddPhotos,
                            onEditPerson = { viewModel.openPersonEditor(it.id) }
                        )
                        if (state.pairChips.isNotEmpty()) {
                            Spacer(modifier = Modifier.height(18.dp))
                            PairSwitcherStrip(
                                pairs = state.pairChips,
                                activePair = state.activePair,
                                onSelectPair = { viewModel.selectPair(it) },
                                onAddMore = launchAddPhotos
                            )
                        } else if (state.persons.size == 2) {
                            Spacer(modifier = Modifier.height(8.dp))
                            AddMorePhotosLink(onClick = launchAddPhotos)
                        }
                    }

                    Column(
                        modifier = Modifier
                            .weight(0.92f)
                            .verticalScroll(rememberScrollState()),
                        verticalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        EngineModeToggle(
                            selectedMode = state.engineMode,
                            arcFaceAvailable = state.arcFaceAvailable,
                            onSelectMode = { viewModel.setEngineMode(it) }
                        )
                        ComparisonDetailsArea(
                            state = state,
                            onAddPhotos = launchAddPhotos,
                            onRetryPerson = { viewModel.retryPerson(it) },
                            onReplacePerson = { personId ->
                                replaceTargetId = personId
                                singleReplacePicker.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                )
                            },
                            onCopyTraitsText = { viewModel.copyTraitsTextToClipboard() }
                        )
                    }
                }
            } else {
                Box(
                    modifier = Modifier.fillMaxSize(),
                    contentAlignment = Alignment.TopCenter
                ) {
                    Column(
                        modifier = Modifier
                            .widthIn(max = 560.dp)
                            .fillMaxWidth()
                            .verticalScroll(rememberScrollState())
                            .padding(horizontal = 20.dp, vertical = 12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally
                    ) {
                        PortraitPairView(
                            first = state.activeFirst,
                            second = state.activeSecond,
                            result = state.activeResult,
                            onAddFirst = launchAddPhotos,
                            onAddSecond = launchAddPhotos,
                            onEditPerson = { viewModel.openPersonEditor(it.id) }
                        )

                        Spacer(modifier = Modifier.height(14.dp))

                        EngineModeToggle(
                            selectedMode = state.engineMode,
                            arcFaceAvailable = state.arcFaceAvailable,
                            onSelectMode = { viewModel.setEngineMode(it) }
                        )

                        if (state.pairChips.isNotEmpty()) {
                            Spacer(modifier = Modifier.height(16.dp))
                            PairSwitcherStrip(
                                pairs = state.pairChips,
                                activePair = state.activePair,
                                onSelectPair = { viewModel.selectPair(it) },
                                onAddMore = launchAddPhotos
                            )
                        } else if (state.persons.size == 2) {
                            Spacer(modifier = Modifier.height(8.dp))
                            AddMorePhotosLink(onClick = launchAddPhotos)
                        }

                        Spacer(modifier = Modifier.height(16.dp))

                        ComparisonDetailsArea(
                            state = state,
                            onAddPhotos = launchAddPhotos,
                            onRetryPerson = { viewModel.retryPerson(it) },
                            onReplacePerson = { personId ->
                                replaceTargetId = personId
                                singleReplacePicker.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                                )
                            },
                            onCopyTraitsText = { viewModel.copyTraitsTextToClipboard() }
                        )

                        Spacer(modifier = Modifier.height(24.dp))
                    }
                }
            }
        }
    }

    if (showInfoDialog) {
        AboutInfoDialog(
            activeResult = state.activeResult,
            onDismiss = { showInfoDialog = false }
        )
    }

    val editingPerson = state.editingPersonId?.let { id -> state.persons.find { it.id == id } }
    if (editingPerson != null) {
        CropAdjustDialog(
            person = editingPerson,
            sourceBitmap = editingSourceBitmap,
            onDismiss = { viewModel.dismissPersonEditor() },
            onSave = { adj, label ->
                viewModel.updatePersonCropAndLabel(editingPerson.id, adj, label)
            },
            onReplace = {
                replaceTargetId = editingPerson.id
                viewModel.dismissPersonEditor()
                singleReplacePicker.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)
                )
            },
            onRemove = {
                viewModel.removePhoto(editingPerson.id)
            }
        )
    }

    if (state.showCardPreview) {
        CardPreviewSheet(
            cardBitmap = previewBitmap,
            cardThemeMode = state.cardThemeMode,
            isExporting = state.isExporting,
            onSelectCardTheme = { viewModel.setCardThemeMode(it) },
            onCopy = { viewModel.copyCardToClipboard() },
            onSave = { viewModel.saveCardToGallery() },
            onShare = { viewModel.shareCard() },
            onDismiss = { viewModel.dismissCardPreview() }
        )
    }
}

@Composable
private fun AddMorePhotosLink(onClick: () -> Unit) {
    TextButton(
        onClick = onClick,
        modifier = Modifier.testTag("add_third_photo_button")
    ) {
        Icon(
            imageVector = Icons.Rounded.Add,
            contentDescription = null,
            tint = MaterialTheme.colorScheme.primary,
            modifier = Modifier.size(18.dp)
        )
        Spacer(modifier = Modifier.size(6.dp))
        Text(
            text = stringResource(R.string.action_add_third_photo),
            style = MaterialTheme.typography.labelLarge,
            color = MaterialTheme.colorScheme.primary
        )
    }
}

@Composable
private fun ComparisonDetailsArea(
    state: com.example.model.ComparisonUiState,
    onAddPhotos: () -> Unit,
    onRetryPerson: (String) -> Unit,
    onReplacePerson: (String) -> Unit,
    onCopyTraitsText: () -> Unit
) {
    val extras = IdentikaThemeDefaults.colors
    val first = state.activeFirst
    val second = state.activeSecond
    val result = state.activeResult
    val decodeErrorPerson = when {
        first?.status == PersonStatus.DecodeError -> first
        second?.status == PersonStatus.DecodeError -> second
        else -> state.persons.firstOrNull { it.status == PersonStatus.DecodeError }
    }

    when {
        result != null -> {
            TraitBreakdownCard(
                result = result,
                onCopyText = onCopyTraitsText
            )
        }
        decodeErrorPerson != null -> {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.errorContainer,
                modifier = Modifier
                    .fillMaxWidth()
                    .testTag("decode_error_card")
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp)
                ) {
                    Text(
                        text = stringResource(R.string.status_error_decode),
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.error
                    )
                    Text(
                        text = stringResource(R.string.status_error_decode_detail),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(
                            onClick = { onRetryPerson(decodeErrorPerson.id) },
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .testTag("retry_decode_button")
                        ) {
                            Text(stringResource(R.string.action_retry))
                        }
                        OutlinedButton(
                            onClick = { onReplacePerson(decodeErrorPerson.id) },
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(48.dp)
                                .testTag("replace_decode_button")
                        ) {
                            Text(stringResource(R.string.action_replace_photo))
                        }
                    }
                }
            }
        }
        state.persons.size >= 2 &&
            (first?.status == PersonStatus.NoFaceFound || second?.status == PersonStatus.NoFaceFound) -> {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.errorContainer,
                modifier = Modifier.fillMaxWidth()
            ) {
                Column(
                    modifier = Modifier.padding(18.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp)
                ) {
                    Text(
                        text = stringResource(R.string.status_no_face),
                        style = MaterialTheme.typography.titleSmall,
                        color = MaterialTheme.colorScheme.error
                    )
                    Text(
                        text = stringResource(R.string.status_no_face_detail),
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurface
                    )
                }
            }
        }
        state.isAnalyzingAny -> {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, extras.border, RoundedCornerShape(18.dp))
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    modifier = Modifier.padding(20.dp)
                ) {
                    CircularProgressIndicator(
                        modifier = Modifier.size(20.dp),
                        strokeWidth = 2.5.dp,
                        color = MaterialTheme.colorScheme.primary
                    )
                    Text(
                        text = stringResource(R.string.status_analyzing),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant
                    )
                }
            }
        }
        state.persons.size == 1 -> {
            Surface(
                shape = RoundedCornerShape(18.dp),
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, extras.border, RoundedCornerShape(18.dp))
            ) {
                Column(
                    modifier = Modifier.padding(20.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(12.dp)
                ) {
                    Text(
                        text = stringResource(R.string.single_photo_hint),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Button(
                        onClick = onAddPhotos,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                            .testTag("add_second_photo_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.AddPhotoAlternate,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(8.dp))
                        Text(stringResource(R.string.action_add_photo))
                    }
                }
            }
        }
        else -> {
            Surface(
                shape = RoundedCornerShape(20.dp),
                color = MaterialTheme.colorScheme.surface,
                modifier = Modifier
                    .fillMaxWidth()
                    .border(1.dp, extras.border, RoundedCornerShape(20.dp))
            ) {
                Column(
                    modifier = Modifier.padding(22.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    Text(
                        text = stringResource(R.string.empty_state_title),
                        style = MaterialTheme.typography.titleMedium.copy(fontWeight = FontWeight.Bold),
                        color = MaterialTheme.colorScheme.onSurface,
                        textAlign = TextAlign.Center
                    )
                    Text(
                        text = stringResource(R.string.empty_state_subtitle),
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        textAlign = TextAlign.Center
                    )
                    Spacer(modifier = Modifier.height(6.dp))
                    Button(
                        onClick = onAddPhotos,
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(52.dp)
                            .testTag("add_photo_primary_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.AddPhotoAlternate,
                            contentDescription = null,
                            modifier = Modifier.size(19.dp)
                        )
                        Spacer(modifier = Modifier.size(8.dp))
                        Text(stringResource(R.string.action_add_photos_many))
                    }
                }
            }
        }
    }
}

@Composable
private fun ExportActionBar(
    isExporting: Boolean,
    onCopy: () -> Unit,
    onSave: () -> Unit,
    onPreview: () -> Unit
) {
    val extras = IdentikaThemeDefaults.colors

    Surface(
        color = MaterialTheme.colorScheme.surface,
        tonalElevation = 0.dp,
        modifier = Modifier.fillMaxWidth()
    ) {
        Column(modifier = Modifier.navigationBarsPadding()) {
            HorizontalDivider(color = extras.border, thickness = 1.dp)
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalAlignment = Alignment.CenterVertically
            ) {
                Button(
                    onClick = onCopy,
                    enabled = !isExporting,
                    shape = RoundedCornerShape(12.dp),
                    colors = ButtonDefaults.buttonColors(
                        containerColor = MaterialTheme.colorScheme.primary,
                        contentColor = MaterialTheme.colorScheme.onPrimary
                    ),
                    modifier = Modifier
                        .weight(1f)
                        .height(50.dp)
                        .testTag("copy_card_button")
                ) {
                    if (isExporting) {
                        CircularProgressIndicator(
                            modifier = Modifier.size(18.dp),
                            strokeWidth = 2.dp,
                            color = MaterialTheme.colorScheme.onPrimary
                        )
                    } else {
                        Icon(
                            imageVector = Icons.Outlined.ContentCopy,
                            contentDescription = null,
                            modifier = Modifier.size(18.dp)
                        )
                        Spacer(modifier = Modifier.size(6.dp))
                        Text(
                            text = stringResource(R.string.action_copy_card),
                            maxLines = 1
                        )
                    }
                }

                OutlinedButton(
                    onClick = onSave,
                    enabled = !isExporting,
                    shape = RoundedCornerShape(12.dp),
                    modifier = Modifier
                        .weight(1f)
                        .height(50.dp)
                        .testTag("save_card_button")
                ) {
                    Icon(
                        imageVector = Icons.Outlined.Download,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp)
                    )
                    Spacer(modifier = Modifier.size(6.dp))
                    Text(
                        text = stringResource(R.string.action_save_card),
                        maxLines = 1
                    )
                }

                Surface(
                    shape = CircleShape,
                    color = MaterialTheme.colorScheme.primaryContainer,
                    modifier = Modifier
                        .size(48.dp)
                        .clip(CircleShape)
                ) {
                    IconButton(
                        onClick = onPreview,
                        enabled = !isExporting,
                        modifier = Modifier
                            .fillMaxSize()
                            .testTag("preview_card_button")
                    ) {
                        Icon(
                            imageVector = Icons.Outlined.ViewCarousel,
                            contentDescription = stringResource(R.string.action_preview_card),
                            tint = MaterialTheme.colorScheme.primary,
                            modifier = Modifier.size(20.dp)
                        )
                    }
                }
            }
        }
    }
}
