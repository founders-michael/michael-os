package com.michaelos.feature.myday

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.michaelos.core.data.AccountRepository
import com.michaelos.core.data.TaskChanges
import com.michaelos.core.model.Outcome
import dagger.hilt.android.lifecycle.HiltViewModel
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import javax.inject.Inject

/** The initials for My Day's account button, read again when another screen changes something (a renamed account). */
@HiltViewModel
class AccountInitialsViewModel
    @Inject
    constructor(
        private val accounts: AccountRepository,
        changes: TaskChanges,
    ) : ViewModel() {
        private val mutableInitials = MutableStateFlow<String?>(null)
        val initials: StateFlow<String?> = mutableInitials.asStateFlow()

        init {
            viewModelScope.launch {
                changes.version.collect {
                    (accounts.account() as? Outcome.Success)?.let { mutableInitials.value = it.value.identity.initials }
                }
            }
        }
    }
