import React, { useEffect, useRef, useState } from 'react';
import { Image, Pressable, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { newId, nowIso } from '@/db';
import {
  photoSlotsShown, slotsFor, type CommissioningPhoto, type PhotoSlot, type PhotoSlotDef,
} from '@/domain/commissioning';
import { CAPTURE_QUALITY } from '@/domain/photoStore';
import { keepPhoto, photoUri } from '@/export/photoFiles';
import { shrinkForStorage } from '@/export/photoResize';
import { useTheme } from '@/theme';
import { showAlert } from '@/components/alert';
import { Button, Chip, Field, Rowed, Txt } from '@/components/ui';
import type { SectionProps } from './types';

/**
 * The photographs, as a short list of the ones worth taking.
 *
 * A technician asked for "photos" takes three of the ceiling. Asked for the
 * old panel, the new one open and closed, and the battery label with its
 * dates, they take the photos the office and the next technician need. The
 * list follows the work types; none is compulsory, and the suggested ones
 * missing are mentioned before completing rather than refused.
 *
 * Each photograph is copied into document storage the moment it is taken
 * (the assessment screen's rule): the picker's cache can be cleared at any
 * time, and a report pointing at a file that is gone has a gap in it.
 */
export function PhotosSection({ record, patch, locked }: SectionProps) {
  const t = useTheme();
  // A slot off this work's list still shows while it holds a photo: the PDF prints every photo on the record.
  const listed = new Set(slotsFor(record.workTypes, record.ewis.power).map((s) => s.key));
  const slots = photoSlotsShown(record.workTypes, record.ewis.power, record.photos);
  const [adding, setAdding] = useState<PhotoSlot | null>(null);

  /*
   * The list as it stands now, not as it stood when a button was pressed.
   * Adding a photo takes seconds (the picker, the shrink, the copy), and a
   * second photo started meanwhile, or a removal confirmed meanwhile, built
   * its list from the render it began in: the photo saved in between was
   * dropped from the report. So every change is made to the latest list,
   * through the latest patch, and the list is updated here at once rather
   * than on the next render.
   */
  const latest = useRef(record.photos);
  const patchNow = useRef(patch);
  useEffect(() => {
    latest.current = record.photos;
    patchNow.current = patch;
  });
  const setPhotos = (change: (photos: CommissioningPhoto[]) => CommissioningPhoto[]) => {
    const next = change(latest.current);
    latest.current = next;
    patchNow.current({ photos: next });
  };

  const add = async (slot: PhotoSlotDef, fromCamera: boolean) => {
    setAdding(slot.key);
    try {
      const perm = fromCamera
        ? await ImagePicker.requestCameraPermissionsAsync()
        : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        showAlert('Permission needed', fromCamera ? 'Allow camera access to add a photo.' : 'Allow photo access to add a photo.');
        return;
      }
      const result = fromCamera
        ? await ImagePicker.launchCameraAsync({ quality: CAPTURE_QUALITY })
        : await ImagePicker.launchImageLibraryAsync({ quality: CAPTURE_QUALITY });
      if (result.canceled || !result.assets[0]) return;
      const sourceUri = await shrinkForStorage(result.assets[0]);
      const id = newId();
      const takenAt = nowIso();
      const kept = await keepPhoto({
        id, sourceUri, subject: 'report', subjectId: record.id, takenAt, caption: slot.key === 'other' ? '' : slot.label,
      });
      setPhotos((photos) => [...photos, { id, slot: slot.key, path: kept.path, caption: '', takenAt }]);
    } catch (e) {
      showAlert('Photo not saved', `It was not added. ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setAdding(null);
    }
  };

  const change = (id: string, fields: Partial<CommissioningPhoto>) =>
    setPhotos((photos) => photos.map((p) => (p.id === id ? { ...p, ...fields } : p)));

  const remove = (photo: CommissioningPhoto) => showAlert('Remove this photo?', 'It comes off the report. The file stays on the phone.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => setPhotos((photos) => photos.filter((p) => p.id !== photo.id)) },
  ]);

  const taken = record.photos.length;
  return (
    <>
      <Txt size="sm" tone="muted" style={{ lineHeight: 19 }}>
        {taken ? `${taken} photo${taken === 1 ? '' : 's'} on the report. ` : ''}
        The suggested ones are what the office looks for. Add a caption where the photo needs one.
      </Txt>
      {slots.map((slot) => {
        const mine = record.photos.filter((p) => p.slot === slot.key);
        return (
          <View
            key={slot.key}
            style={{
              gap: t.space(2), padding: t.space(3), borderRadius: t.radius.md,
              backgroundColor: t.color.surfaceAlt, borderWidth: 1, borderColor: mine.length ? t.color.pass : t.color.border,
            }}
          >
            <Rowed gap={2}>
              <MaterialCommunityIcons
                name={mine.length ? 'check-circle' : 'camera-outline'}
                size={20}
                color={mine.length ? t.color.pass : t.color.textMuted}
              />
              <Txt weight="700" style={{ flex: 1 }}>{slot.label}</Txt>
              {slot.suggested && !mine.length ? <Chip label="Suggested" tone="accent" /> : null}
            </Rowed>
            {!listed.has(slot.key) ? (
              <Txt size="xs" tone="muted" style={{ lineHeight: 17 }}>
                Not on the list for these works, but still on the report. Remove it if it does not belong.
              </Txt>
            ) : null}
            {mine.map((p) => (
              <Rowed key={p.id} gap={2} align="flex-start">
                <Image
                  source={{ uri: photoUri(p.path) }}
                  accessibilityLabel={p.caption || slot.label}
                  style={{ width: 72, height: 72, borderRadius: t.radius.sm, backgroundColor: t.color.surface }}
                />
                <View style={{ flex: 1 }}>
                  <Field
                    value={p.caption}
                    onChangeText={(v) => change(p.id, { caption: v })}
                    placeholder={slot.key === 'other' ? 'What this shows' : 'Caption (optional)'}
                    editable={!locked}
                  />
                </View>
                {!locked ? (
                  <Pressable
                    onPress={() => remove(p)}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel="Remove this photo"
                    style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <MaterialCommunityIcons name="close-circle-outline" size={22} color={t.color.textFaint} />
                  </Pressable>
                ) : null}
              </Rowed>
            ))}
            {!locked && listed.has(slot.key) ? (
              <Rowed gap={2}>
                <Button
                  title={mine.length ? 'Another' : 'Camera'}
                  variant="secondary"
                  compact
                  style={{ flex: 1 }}
                  loading={adding === slot.key}
                  // One photo at a time: the spinner is on one slot, and the picker is one screen.
                  disabled={adding !== null}
                  onPress={() => { void add(slot, true); }}
                  icon={<MaterialCommunityIcons name="camera" size={16} color={t.color.accentText} />}
                />
                <Button
                  title="Gallery"
                  variant="ghost"
                  compact
                  style={{ flex: 1 }}
                  disabled={adding !== null}
                  onPress={() => { void add(slot, false); }}
                  icon={<MaterialCommunityIcons name="image-multiple-outline" size={16} color={t.color.accentText} />}
                />
              </Rowed>
            ) : null}
          </View>
        );
      })}
    </>
  );
}
