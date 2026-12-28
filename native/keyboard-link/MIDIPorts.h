// SPDX-License-Identifier: GPL-3.0-or-later
#pragma once
#include <stdbool.h>
#include <stdint.h>

// Core MIDI calls clients on system-owned threads. Deliver bounded, copied
// packets and port changes on the main queue, alongside Core Bluetooth.
typedef void (^KLPortChange)(void);
typedef void (^KLLightPacket)(const uint8_t * _Nonnull bytes, int length);
bool KLStartMIDI(KLPortChange _Nonnull changed);
bool KLHasSystemKeyboard(void);
bool KLPublishMIDI(bool testing, KLLightPacket _Nonnull lights);
bool KLReceiveMIDI(const uint8_t * _Nonnull bytes, int length);
void KLStopMIDI(void);
