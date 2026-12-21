package com.example.viewmodel

import android.app.Application
import android.content.res.Configuration
import android.graphics.Bitmap
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.example.R
import com.example.data.ThemePreferences
import com.example.engine.CardExporter
import com.example.engine.ImageDecoderUtil
import com.example.engine.OfflineFaceEngine
import com.example.model.CardThemeMode
import com.example.model.ComparisonEngineMode
import com.example.model.ComparisonResult
import com.example.model.ComparisonUiState
import com.example.model.CropAdjustment
import com.example.model.PersonPairKey
import com.example.model.PersonPhoto
import com.example.model.PersonStatus
import com.example.model.ThemeMode
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.util.UUID

sealed interface UiEvent {
    data class ShowMessage(val message: String) : UiEvent
}

class ComparisonViewModel(application: Application) : AndroidViewModel(application) {

    private val appContext = application.applicationContext
    private val faceEngine = OfflineFaceEngine(appContext)
    private val prefs = ThemePreferences(appContext)

    private val _uiState = MutableStateFlow(ComparisonUiState())
    val uiState: StateFlow<ComparisonUiState> = _uiState.asStateFlow()

    private val _events = MutableSharedFlow<UiEvent>(extraBufferCapacity = 4)
    val events: SharedFlow<UiEvent> = _events.asSharedFlow()

    private val _previewCardBitmap = MutableStateFlow<Bitmap?>(null)
    val previewCardBitmap: StateFlow<Bitmap?> = _previewCardBitmap.asStateFlow()

    private val _editingSourceBitmap = MutableStateFlow<Bitmap?>(null)
    val editingSourceBitmap: StateFlow<Bitmap?> = _editingSourceBitmap.asStateFlow()

    private data class PreviewCardCacheKey(
        val pairKey: PersonPairKey,
        val firstLabel: String,
        val secondLabel: String,
        val firstPortrait: Bitmap?,
        val secondPortrait: Bitmap?,
        val result: ComparisonResult,
        val cardTheme: CardThemeMode
    )

    private var previewCardCacheKey: PreviewCardCacheKey? = null
    private var nextPersonNumber = 1
    private var recomputeJob: Job? = null
    private var previewJob: Job? = null
    private var editDecodeJob: Job? = null
    private val personJobs = mutableMapOf<String, Job>()

    // Serialize decode + ML Kit + ArcFace inference to eliminate peak RAM/CPU spikes on multi-photo picks
    private val photoProcessingSemaphore = Semaphore(permits = 1)

    init {
        viewModelScope.launch {
            prefs.themeModeFlow.collect { mode ->
                _uiState.update { it.copy(themeMode = mode) }
            }
        }
        viewModelScope.launch {
            prefs.cardThemeModeFlow.collect { mode ->
                _uiState.update { it.copy(cardThemeMode = mode) }
                if (_uiState.value.showCardPreview) {
                    refreshPreviewBitmap()
                }
            }
        }
        viewModelScope.launch {
            prefs.engineModeFlow.collect { mode ->
                var changed = false
                _uiState.update { state ->
                    val effective = if (mode == ComparisonEngineMode.ARCFACE && !state.arcFaceAvailable) {
                        ComparisonEngineMode.GEOMETRY_HOG
                    } else mode
                    changed = effective != state.engineMode
                    state.copy(engineMode = effective)
                }
                if (changed && _uiState.value.persons.count { it.features != null } >= 2) {
                    recomputeAllPairs(forceRecompute = true)
                }
            }
        }
    }

    fun setEngineMode(mode: ComparisonEngineMode) {
        if (mode == ComparisonEngineMode.ARCFACE && !_uiState.value.arcFaceAvailable) {
            _events.tryEmit(UiEvent.ShowMessage(appContext.getString(R.string.arcface_unavailable_notice)))
            return
        }
        if (_uiState.value.engineMode == mode) return
        _uiState.update { it.copy(engineMode = mode) }
        viewModelScope.launch {
            prefs.setEngineMode(mode)
        }
        recomputeAllPairs(forceRecompute = true)
    }

    fun cycleThemeMode() {
        val next = when (_uiState.value.themeMode) {
            ThemeMode.SYSTEM -> ThemeMode.LIGHT
            ThemeMode.LIGHT -> ThemeMode.DARK
            ThemeMode.DARK -> ThemeMode.SYSTEM
        }
        _uiState.update { it.copy(themeMode = next) }
        viewModelScope.launch {
            prefs.setThemeMode(next)
            val label = when (next) {
                ThemeMode.SYSTEM -> appContext.getString(R.string.theme_system)
                ThemeMode.LIGHT -> appContext.getString(R.string.theme_light)
                ThemeMode.DARK -> appContext.getString(R.string.theme_dark)
            }
            _events.tryEmit(UiEvent.ShowMessage(label))
        }
    }

    fun setCardThemeMode(mode: CardThemeMode) {
        if (_uiState.value.cardThemeMode == mode) return
        _uiState.update { it.copy(cardThemeMode = mode) }
        viewModelScope.launch {
            prefs.setCardThemeMode(mode)
            refreshPreviewBitmap()
        }
    }

    fun addPhotos(uris: List<Uri>) {
        if (uris.isEmpty()) return
        val newEntries = uris.map { uri ->
            val label = appContext.getString(R.string.person_label_format, nextPersonNumber++)
            PersonPhoto(
                id = UUID.randomUUID().toString(),
                uri = uri,
                label = label,
                status = PersonStatus.Analyzing
            )
        }

        _uiState.update { state ->
            val updatedList = state.persons + newEntries
            val pair = state.activePair ?: if (updatedList.size >= 2) {
                PersonPairKey.of(updatedList[0].id, updatedList[1].id)
            } else null
            state.copy(persons = updatedList, activePair = pair)
        }

        newEntries.forEach { entry ->
            processPersonPhoto(entry.id, entry.uri)
        }
    }

    fun replacePhoto(personId: String, newUri: Uri) {
        _uiState.update { state ->
            val updatedPersons = state.persons.map { p ->
                if (p.id == personId) {
                    p.copy(
                        uri = newUri,
                        status = PersonStatus.Analyzing,
                        adjustment = CropAdjustment(),
                        features = null,
                        croppedPortrait = null,
                        thumbBitmap = null,
                        autoCropRectNorm = null
                    )
                } else p
            }
            val filteredResults = state.results.filterKeys { key ->
                key.firstId != personId && key.secondId != personId
            }
            state.copy(
                persons = updatedPersons,
                results = filteredResults,
                editingPersonId = null
            )
        }
        cancelPersonEditorDecode()
        processPersonPhoto(personId, newUri)
    }

    fun removePhoto(personId: String) {
        personJobs.remove(personId)?.cancel()
        if (_uiState.value.editingPersonId == personId) {
            cancelPersonEditorDecode()
        }
        _uiState.update { state ->
            val remaining = state.persons.filterNot { it.id == personId }
            val filteredResults = state.results.filterKeys { key ->
                key.firstId != personId && key.secondId != personId
            }
            val nextPair = when {
                remaining.size < 2 -> null
                state.activePair != null &&
                    remaining.any { it.id == state.activePair.firstId } &&
                    remaining.any { it.id == state.activePair.secondId } -> state.activePair
                else -> PersonPairKey.of(remaining[0].id, remaining[1].id)
            }
            if (remaining.isEmpty()) nextPersonNumber = 1
            if (remaining.size < 2) {
                previewCardCacheKey = null
                _previewCardBitmap.value = null
            }
            state.copy(
                persons = remaining,
                results = filteredResults,
                activePair = nextPair,
                editingPersonId = null,
                showCardPreview = if (remaining.size < 2) false else state.showCardPreview
            )
        }
    }

    fun clearAll() {
        personJobs.values.forEach { it.cancel() }
        personJobs.clear()
        recomputeJob?.cancel()
        previewJob?.cancel()
        cancelPersonEditorDecode()
        nextPersonNumber = 1
        previewCardCacheKey = null
        _previewCardBitmap.value = null
        _uiState.update { state ->
            ComparisonUiState(
                themeMode = state.themeMode,
                cardThemeMode = state.cardThemeMode,
                engineMode = state.engineMode,
                arcFaceAvailable = state.arcFaceAvailable
            )
        }
    }

    fun selectPair(pairKey: PersonPairKey) {
        _uiState.update { it.copy(activePair = pairKey) }
        if (_uiState.value.showCardPreview) {
            refreshPreviewBitmap()
        }
    }

    fun openPersonEditor(personId: String) {
        val person = _uiState.value.persons.find { it.id == personId } ?: return
        editDecodeJob?.cancel()
        _editingSourceBitmap.value = null
        _uiState.update { it.copy(editingPersonId = personId) }
        editDecodeJob = viewModelScope.launch {
            val decoded = ImageDecoderUtil.decodeOrientedBitmap(appContext, person.uri)
            if (_uiState.value.editingPersonId == personId) {
                _editingSourceBitmap.value = decoded
            }
        }
    }

    fun dismissPersonEditor() {
        cancelPersonEditorDecode()
        _uiState.update { it.copy(editingPersonId = null) }
    }

    private fun cancelPersonEditorDecode() {
        editDecodeJob?.cancel()
        editDecodeJob = null
        _editingSourceBitmap.value = null
    }

    fun updatePersonCropAndLabel(
        personId: String,
        newAdjustment: CropAdjustment,
        newLabel: String
    ) {
        val current = _uiState.value.persons.find { it.id == personId } ?: return
        val cleanLabel = newLabel.trim().ifBlank { current.label }.take(24)
        val cachedSource = _editingSourceBitmap.value
        val cropChanged = newAdjustment != current.adjustment

        viewModelScope.launch {
            val (newCropped, newThumb) = if (cropChanged) {
                withContext(Dispatchers.Default) {
                    val source = cachedSource
                        ?: ImageDecoderUtil.decodeOrientedBitmap(appContext, current.uri)
                    val baseRect = current.autoCropRectNorm
                    if (source != null && baseRect != null) {
                        val portrait = ImageDecoderUtil.renderCroppedPortrait(source, baseRect, newAdjustment)
                        portrait to ImageDecoderUtil.createThumbnail(portrait)
                    } else {
                        current.croppedPortrait to current.thumbBitmap
                    }
                }
            } else {
                current.croppedPortrait to current.thumbBitmap
            }

            cancelPersonEditorDecode()
            _uiState.update { state ->
                val updated = state.persons.map { p ->
                    if (p.id == personId) {
                        p.copy(
                            label = cleanLabel,
                            adjustment = newAdjustment,
                            croppedPortrait = newCropped,
                            thumbBitmap = newThumb
                        )
                    } else p
                }
                state.copy(persons = updated, editingPersonId = null)
            }
            if (_uiState.value.showCardPreview) {
                refreshPreviewBitmap()
            }
        }
    }

    fun retryPerson(personId: String) {
        val person = _uiState.value.persons.find { it.id == personId } ?: return
        _uiState.update { state ->
            state.copy(
                persons = state.persons.map {
                    if (it.id == personId) it.copy(status = PersonStatus.Analyzing) else it
                }
            )
        }
        processPersonPhoto(personId, person.uri)
    }

    private fun processPersonPhoto(personId: String, uri: Uri) {
        personJobs.remove(personId)?.cancel()
        val job = viewModelScope.launch {
            try {
                photoProcessingSemaphore.withPermit {
                    val bitmap = ImageDecoderUtil.decodeOrientedBitmap(appContext, uri)
                    if (bitmap == null) {
                        _uiState.update { state ->
                            state.copy(
                                persons = state.persons.map { p ->
                                    if (p.id == personId) p.copy(status = PersonStatus.DecodeError) else p
                                }
                            )
                        }
                        return@withPermit
                    }

                    val analysis = faceEngine.analyzeBitmap(bitmap)
                    if (analysis == null) {
                        val fallbackRect = ImageDecoderUtil.defaultPortraitCropNorm(bitmap.width, bitmap.height)
                        val (fallbackCrop, fallbackThumb) = withContext(Dispatchers.Default) {
                            val crop = ImageDecoderUtil.renderCroppedPortrait(bitmap, fallbackRect, CropAdjustment())
                            crop to ImageDecoderUtil.createThumbnail(crop)
                        }
                        _uiState.update { state ->
                            state.copy(
                                persons = state.persons.map { p ->
                                    if (p.id == personId) {
                                        p.copy(
                                            autoCropRectNorm = fallbackRect,
                                            croppedPortrait = fallbackCrop,
                                            thumbBitmap = fallbackThumb,
                                            features = null,
                                            status = PersonStatus.NoFaceFound
                                        )
                                    } else p
                                }
                            )
                        }
                        return@withPermit
                    }

                    val (cropped, thumb) = withContext(Dispatchers.Default) {
                        val crop = ImageDecoderUtil.renderCroppedPortrait(
                            bitmap,
                            analysis.autoCropRectNorm,
                            CropAdjustment()
                        )
                        crop to ImageDecoderUtil.createThumbnail(crop)
                    }

                    val arcAvailable = analysis.features.arcFaceEmbedding != null
                    val notifyFallback = !arcAvailable && _uiState.value.arcFaceAvailable

                    _uiState.update { state ->
                        val updatedPersons = state.persons.map { p ->
                            if (p.id == personId) {
                                p.copy(
                                    autoCropRectNorm = analysis.autoCropRectNorm,
                                    croppedPortrait = cropped,
                                    thumbBitmap = thumb,
                                    features = analysis.features,
                                    status = PersonStatus.Ready
                                )
                            } else p
                        }
                        state.copy(
                            persons = updatedPersons,
                            arcFaceAvailable = state.arcFaceAvailable && arcAvailable,
                            engineMode = if (!arcAvailable) ComparisonEngineMode.GEOMETRY_HOG else state.engineMode
                        )
                    }

                    if (notifyFallback) {
                        _events.tryEmit(UiEvent.ShowMessage(appContext.getString(R.string.arcface_unavailable_notice)))
                    }

                    recomputeAllPairs(forceRecompute = false)
                }
            } finally {
                personJobs.remove(personId)
            }
        }
        personJobs[personId] = job
    }

    private fun recomputeAllPairs(forceRecompute: Boolean) {
        recomputeJob?.cancel()
        recomputeJob = viewModelScope.launch(Dispatchers.Default) {
            val state = _uiState.value
            val readyPersons = state.persons.filter { it.features != null }
            if (readyPersons.size < 2) return@launch

            val mode = state.engineMode
            val newResults = if (forceRecompute) mutableMapOf() else state.results.toMutableMap()
            for (i in 0 until readyPersons.size) {
                for (j in i + 1 until readyPersons.size) {
                    val a = readyPersons[i]
                    val b = readyPersons[j]
                    val key = PersonPairKey.of(a.id, b.id)
                    if (forceRecompute || !newResults.containsKey(key)) {
                        val fa = a.features ?: continue
                        val fb = b.features ?: continue
                        newResults[key] = faceEngine.compare(key, fa, fb, mode)
                    }
                }
            }

            _uiState.update { current ->
                if (current.engineMode != mode) return@update current
                val validIds = current.persons.mapTo(mutableSetOf()) { it.id }
                val filtered = newResults.filterKeys { it.firstId in validIds && it.secondId in validIds }
                current.copy(results = filtered)
            }
            if (_uiState.value.showCardPreview) {
                refreshPreviewBitmap()
            }
        }
    }

    fun openCardPreview() {
        val state = _uiState.value
        if (state.activeFirst == null || state.activeSecond == null || state.activeResult == null) return
        _uiState.update { it.copy(showCardPreview = true) }
        refreshPreviewBitmap()
    }

    fun dismissCardPreview() {
        previewJob?.cancel()
        _uiState.update { it.copy(showCardPreview = false) }
    }

    private fun buildCardCacheKey(
        first: PersonPhoto,
        second: PersonPhoto,
        result: ComparisonResult,
        cardTheme: CardThemeMode
    ) = PreviewCardCacheKey(
        pairKey = result.pairKey,
        firstLabel = first.label,
        secondLabel = second.label,
        firstPortrait = first.croppedPortrait,
        secondPortrait = second.croppedPortrait,
        result = result,
        cardTheme = cardTheme
    )

    private fun refreshPreviewBitmap() {
        val state = _uiState.value
        val first = state.activeFirst ?: return
        val second = state.activeSecond ?: return
        val result = state.activeResult ?: return
        val cardTheme = state.cardThemeMode
        val key = buildCardCacheKey(first, second, result, cardTheme)

        if (previewCardCacheKey == key && _previewCardBitmap.value != null) {
            return
        }

        previewJob?.cancel()
        previewJob = viewModelScope.launch(Dispatchers.Default) {
            val rendered = CardExporter.renderHorizontalCard(
                context = appContext,
                first = first,
                second = second,
                result = result,
                cardTheme = cardTheme
            )
            previewCardCacheKey = key
            _previewCardBitmap.value = rendered
        }
    }

    fun copyCardToClipboard() {
        exportCard { bitmap, _ ->
            val ok = CardExporter.copyCardToClipboard(appContext, bitmap)
            val msgRes = if (ok) R.string.copied_snackbar else R.string.export_error_snackbar
            _events.tryEmit(UiEvent.ShowMessage(appContext.getString(msgRes)))
        }
    }

    fun copyTraitsTextToClipboard() {
        val state = _uiState.value
        val first = state.activeFirst ?: return
        val second = state.activeSecond ?: return
        val result = state.activeResult ?: return
        val ok = CardExporter.copyTraitsTextToClipboard(
            context = appContext,
            firstLabel = first.label,
            secondLabel = second.label,
            result = result
        )
        val msgRes = if (ok) R.string.traits_copied_snackbar else R.string.traits_copy_error_snackbar
        _events.tryEmit(UiEvent.ShowMessage(appContext.getString(msgRes)))
    }

    fun saveCardToGallery() {
        exportCard { bitmap, _ ->
            val ok = CardExporter.saveCardToGallery(appContext, bitmap)
            val msgRes = if (ok) R.string.saved_snackbar else R.string.export_error_snackbar
            _events.tryEmit(UiEvent.ShowMessage(appContext.getString(msgRes)))
        }
    }

    fun shareCard() {
        exportCard { bitmap, result ->
            val ok = CardExporter.shareCard(appContext, bitmap, result)
            if (!ok) {
                _events.tryEmit(UiEvent.ShowMessage(appContext.getString(R.string.export_error_snackbar)))
            }
        }
    }

    private fun exportCard(action: suspend (Bitmap, ComparisonResult) -> Unit) {
        val state = _uiState.value
        val first = state.activeFirst ?: return
        val second = state.activeSecond ?: return
        val result = state.activeResult ?: return
        if (state.isExporting) return

        // Use active app theme polarity unless user explicitly previewed card
        val effectiveCardTheme = if (state.showCardPreview) {
            state.cardThemeMode
        } else {
            when (state.themeMode) {
                ThemeMode.DARK -> CardThemeMode.DARK
                ThemeMode.LIGHT -> CardThemeMode.LIGHT
                ThemeMode.SYSTEM -> {
                    val nightMode = appContext.resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK
                    if (nightMode == Configuration.UI_MODE_NIGHT_YES) CardThemeMode.DARK else CardThemeMode.LIGHT
                }
            }
        }

        val key = buildCardCacheKey(first, second, result, effectiveCardTheme)
        val cachedBitmap = _previewCardBitmap.value?.takeIf { previewCardCacheKey == key }

        _uiState.update { it.copy(isExporting = true) }
        viewModelScope.launch {
            try {
                val bitmap = cachedBitmap ?: withContext(Dispatchers.Default) {
                    CardExporter.renderHorizontalCard(
                        context = appContext,
                        first = first,
                        second = second,
                        result = result,
                        cardTheme = effectiveCardTheme
                    ).also { rendered ->
                        previewCardCacheKey = key
                        _previewCardBitmap.value = rendered
                    }
                }
                action(bitmap, result)
            } finally {
                _uiState.update { it.copy(isExporting = false) }
            }
        }
    }

    override fun onCleared() {
        super.onCleared()
        faceEngine.close()
    }
}
