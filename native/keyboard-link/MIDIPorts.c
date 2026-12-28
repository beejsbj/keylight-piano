// SPDX-License-Identifier: GPL-3.0-or-later
#include "MIDIPorts.h"
#include <CoreMIDI/CoreMIDI.h>
#include <dispatch/dispatch.h>
#include <mach/mach_time.h>
#include <stdatomic.h>
#include <string.h>

// A Link process handles one connection, with no background reconnect.
static MIDIClientRef client;
static MIDIEndpointRef source, destination;
enum { packetLimit = 512 };
static atomic_uint outstanding;
static atomic_bool overflowPending;

// Fail closed once if a client floods the destination. A zero length is an
// internal control signal only. Never let a lost light-off packet go unnoticed.
static void overflow(KLLightPacket lights) {
    if (atomic_exchange(&overflowPending, true)) return;
    dispatch_async(dispatch_get_main_queue(), ^{
        const uint8_t sentinel = 0;
        lights(&sentinel, 0);
        atomic_store(&overflowPending, false);
    });
}

static atomic_bool changePending;

bool KLStartMIDI(KLPortChange changed) {
    if (client) return false;
    return MIDIClientCreateWithBlock(CFSTR("Keylight Link"), &client,
        ^(const MIDINotification *event) {
            if (event->messageID != kMIDIMsgSetupChanged &&
                event->messageID != kMIDIMsgObjectAdded &&
                event->messageID != kMIDIMsgObjectRemoved &&
                event->messageID != kMIDIMsgPropertyChanged) return;
            if (atomic_exchange(&changePending, true)) return;
            dispatch_async(dispatch_get_main_queue(), ^{
                atomic_store(&changePending, false);
                if (client) changed();
            });
        }) == noErr;
}

static bool partyName(MIDIObjectRef object, CFStringRef property) {
    CFStringRef value = NULL;
    if (MIDIObjectGetStringProperty(object, property, &value) != noErr || !value) return false;
    CFMutableStringRef flat = CFStringCreateMutableCopy(NULL, 0, value);
    CFRelease(value);
    if (!flat) return false;
    CFStringLowercase(flat, NULL);
    CFStringRef separators[] = {CFSTR(" "), CFSTR("-"), CFSTR("_")};
    for (unsigned i = 0; i < 3; ++i) {
        CFStringFindAndReplace(flat, separators[i], CFSTR(""),
                               CFRangeMake(0, CFStringGetLength(flat)), 0);
    }
    bool matches = CFStringFind(flat, CFSTR("partykey"), 0).location != kCFNotFound;
    CFRelease(flat);
    return matches;
}

static bool otherKeyboard(MIDIEndpointRef ep) {
    if (!ep || ep == source || ep == destination) return false;
    SInt32 offline = 0;
    if (MIDIObjectGetIntegerProperty(ep, kMIDIPropertyOffline, &offline) == noErr && offline) return false;
    if (partyName(ep, kMIDIPropertyDisplayName) || partyName(ep, kMIDIPropertyName)) return true;
    MIDIEntityRef entity = 0;
    MIDIDeviceRef device = 0;
    if (MIDIEndpointGetEntity(ep, &entity) != noErr || !entity ||
        MIDIEntityGetDevice(entity, &device) != noErr || !device) return false;
    if (MIDIObjectGetIntegerProperty(device, kMIDIPropertyOffline, &offline) == noErr && offline) return false;
    return partyName(device, kMIDIPropertyName) || partyName(device, kMIDIPropertyModel);
}

bool KLHasSystemKeyboard(void) {
    ItemCount n = MIDIGetNumberOfSources();
    for (ItemCount i = 0; i < n; ++i) if (otherKeyboard(MIDIGetSource(i))) return true;
    n = MIDIGetNumberOfDestinations();
    for (ItemCount i = 0; i < n; ++i) if (otherKeyboard(MIDIGetDestination(i))) return true;
    return false;
}

static void identify(MIDIEndpointRef endpoint, MIDIUniqueID stableID) {
    // Keep Core MIDI's generated ID if another endpoint has already taken ours.
    MIDIObjectSetIntegerProperty(endpoint, kMIDIPropertyUniqueID, stableID);
    MIDIObjectSetStringProperty(endpoint, kMIDIPropertyManufacturer, CFSTR("Keylight"));
}

bool KLPublishMIDI(bool testing, KLLightPacket lights) {
    if (!client || source || destination || (!testing && KLHasSystemKeyboard())) return false;
    CFStringRef name = testing ? CFSTR("Keylight Link Test") : CFSTR("PartyKeys BLE");
    // MIDI 1.0 is deliberate. The keyboard's lighting commands are SysEx7.
    // Publish the destination first so the first note has a corresponding output.
    OSStatus rc = MIDIDestinationCreateWithBlock(client, name, &destination,
        ^(const MIDIPacketList *list, void *unused) {
            (void)unused;
            const MIDIPacket *packet = &list->packet[0];
            if (list->numPackets > packetLimit) { overflow(lights); return; }
            for (UInt32 i = 0; i < list->numPackets; ++i) {
                if (packet->length >= 9 && packet->length <= 256 && packet->data[0] == 0xf0) {
                    if (atomic_fetch_add(&outstanding, 1) >= packetLimit) {
                        atomic_fetch_sub(&outstanding, 1);
                        overflow(lights);
                        return;
                    }
                    // Copy before returning. Core MIDI can immediately reuse list.
                    struct { uint8_t bytes[256]; int count; } copy = { .count = packet->length };
                    memcpy(copy.bytes, packet->data, packet->length);
                    dispatch_async(dispatch_get_main_queue(), ^{
                        if (destination) lights(copy.bytes, copy.count);
                        atomic_fetch_sub(&outstanding, 1);
                    });
                }
                packet = MIDIPacketNext(packet);
            }
        });
    if (rc != noErr) return false;
    if (!testing) identify(destination, 0x4b4c5044);
    if (MIDISourceCreate(client, name, &source) != noErr) {
        MIDIEndpointDispose(destination);
        destination = 0;
        return false;
    }
    if (!testing) identify(source, 0x4b4c5053);
    return true;
}

bool KLReceiveMIDI(const uint8_t *bytes, int length) {
    if (!source || length < 1 || length > 256) return false;
    MIDIPacketList list;
    MIDIPacket *p = MIDIPacketListInit(&list);
    if (!MIDIPacketListAdd(&list, sizeof(list), p, mach_absolute_time(), length, bytes)) return false;
    return MIDIReceived(source, &list) == noErr;
}

void KLStopMIDI(void) {
    if (source) MIDIEndpointDispose(source);
    if (destination) MIDIEndpointDispose(destination);
    if (client) MIDIClientDispose(client);
    source = destination = client = 0;
}
