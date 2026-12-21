package com.example.data

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.model.CardThemeMode
import com.example.model.ComparisonEngineMode
import com.example.model.ThemeMode
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.map
import java.io.IOException

private val Context.themeDataStore: DataStore<Preferences> by preferencesDataStore(name = "skhozhist_prefs")

class ThemePreferences(private val context: Context) {

    private object Keys {
        val THEME_MODE = stringPreferencesKey("theme_mode")
        val CARD_THEME_MODE = stringPreferencesKey("card_theme_mode")
        val ENGINE_MODE = stringPreferencesKey("engine_mode")
    }

    val themeModeFlow: Flow<ThemeMode> = context.themeDataStore.data
        .catch { e ->
            if (e is IOException) emit(androidx.datastore.preferences.core.emptyPreferences())
            else throw e
        }
        .map { prefs ->
            when (prefs[Keys.THEME_MODE]) {
                ThemeMode.LIGHT.name -> ThemeMode.LIGHT
                ThemeMode.DARK.name -> ThemeMode.DARK
                else -> ThemeMode.SYSTEM
            }
        }

    val cardThemeModeFlow: Flow<CardThemeMode> = context.themeDataStore.data
        .catch { e ->
            if (e is IOException) emit(androidx.datastore.preferences.core.emptyPreferences())
            else throw e
        }
        .map { prefs ->
            when (prefs[Keys.CARD_THEME_MODE]) {
                CardThemeMode.DARK.name -> CardThemeMode.DARK
                else -> CardThemeMode.LIGHT
            }
        }

    val engineModeFlow: Flow<ComparisonEngineMode> = context.themeDataStore.data
        .catch { e ->
            if (e is IOException) emit(androidx.datastore.preferences.core.emptyPreferences())
            else throw e
        }
        .map { prefs ->
            when (prefs[Keys.ENGINE_MODE]) {
                ComparisonEngineMode.GEOMETRY_HOG.name -> ComparisonEngineMode.GEOMETRY_HOG
                else -> ComparisonEngineMode.ARCFACE
            }
        }

    suspend fun setThemeMode(mode: ThemeMode) {
        context.themeDataStore.edit { prefs ->
            prefs[Keys.THEME_MODE] = mode.name
        }
    }

    suspend fun setCardThemeMode(mode: CardThemeMode) {
        context.themeDataStore.edit { prefs ->
            prefs[Keys.CARD_THEME_MODE] = mode.name
        }
    }

    suspend fun setEngineMode(mode: ComparisonEngineMode) {
        context.themeDataStore.edit { prefs ->
            prefs[Keys.ENGINE_MODE] = mode.name
        }
    }
}
