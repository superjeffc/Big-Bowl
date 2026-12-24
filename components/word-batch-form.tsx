import React, { useRef } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';

export const MIN_BATCH_WORDS = 5;
export const MAX_BATCH_WORDS = 25;
export const MAX_WORD_CHARS = 40;

interface WordBatchFormProps {
  inputs: string[];
  onChangeInputs: (next: string[]) => void;
  onSubmit: (validWords: string[]) => void;
  isSubmitting?: boolean;
  submitLabel?: string;
}

export function cleanWord(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').slice(0, MAX_WORD_CHARS);
}

export function WordBatchForm({
  inputs,
  onChangeInputs,
  onSubmit,
  isSubmitting = false,
  submitLabel,
}: WordBatchFormProps) {
  const inputRefs = useRef<(TextInput | null)[]>([]);

  const validWords = inputs.map(cleanWord).filter((w) => w.length > 0);
  const canSubmit = validWords.length >= MIN_BATCH_WORDS && !isSubmitting;
  const remainingNeeded = Math.max(0, MIN_BATCH_WORDS - validWords.length);

  const handleChangeAt = (index: number, value: string) => {
    const next = [...inputs];
    next[index] = value;
    onChangeInputs(next);
  };

  const handleAddSlot = () => {
    if (inputs.length >= MAX_BATCH_WORDS) return;
    const nextIndex = inputs.length;
    onChangeInputs([...inputs, '']);
    setTimeout(() => {
      inputRefs.current[nextIndex]?.focus();
    }, 50);
  };

  const handleRemoveSlot = (index: number) => {
    if (inputs.length <= MIN_BATCH_WORDS) return;
    const next = inputs.filter((_, idx) => idx !== index);
    onChangeInputs(next);
  };

  const handlePressSubmit = () => {
    if (!canSubmit) return;
    onSubmit(validWords);
  };

  const buttonText =
    submitLabel ??
    (remainingNeeded > 0
      ? `Enter ${remainingNeeded} more word${remainingNeeded === 1 ? '' : 's'} (${validWords.length}/${MIN_BATCH_WORDS})`
      : `Toss ${validWords.length} Words in the Bowl`);

  return (
    <View style={styles.container}>
      <Text style={styles.helperText}>
        Enter {MIN_BATCH_WORDS}+ words or short phrases (nouns, people, inside jokes).
      </Text>

      {inputs.map((val, idx) => {
        const isLast = idx === inputs.length - 1;
        const isRemovable = inputs.length > MIN_BATCH_WORDS && idx >= MIN_BATCH_WORDS;

        return (
          <View key={idx} style={styles.inputRow}>
            <View style={styles.indexBadge}>
              <Text style={styles.indexBadgeText}>{idx + 1}</Text>
            </View>
            <View style={styles.inputWrapper}>
              <TextInput
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                style={styles.input}
                placeholder={`Word or phrase #${idx + 1}`}
                placeholderTextColor="#9ca3af"
                value={val}
                onChangeText={(text) => handleChangeAt(idx, text)}
                maxLength={MAX_WORD_CHARS}
                returnKeyType={isLast ? 'done' : 'next'}
                blurOnSubmit={isLast}
                editable={!isSubmitting}
                onSubmitEditing={() => {
                  if (!isLast) {
                    inputRefs.current[idx + 1]?.focus();
                  }
                }}
              />
            </View>
            {isRemovable && (
              <TouchableOpacity
                accessibilityLabel={`Remove word ${idx + 1}`}
                style={styles.removeBtn}
                onPress={() => handleRemoveSlot(idx)}
                disabled={isSubmitting}
              >
                <Text style={styles.removeBtnText}>✕</Text>
              </TouchableOpacity>
            )}
          </View>
        );
      })}

      {inputs.length < MAX_BATCH_WORDS && (
        <TouchableOpacity
          style={styles.addRowBtn}
          onPress={handleAddSlot}
          disabled={isSubmitting}
        >
          <Text style={styles.addRowBtnText}>+ Add Another Word</Text>
        </TouchableOpacity>
      )}

      <TouchableOpacity
        style={[styles.submitBtn, !canSubmit && styles.submitBtnDisabled]}
        onPress={handlePressSubmit}
        disabled={!canSubmit}
      >
        {isSubmitting ? (
          <ActivityIndicator color="#ffffff" />
        ) : (
          <Text style={styles.submitBtnText}>{buttonText}</Text>
        )}
      </TouchableOpacity>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
    maxWidth: 420,
    alignSelf: 'center',
  },
  helperText: {
    fontSize: 13,
    color: '#4b5563',
    textAlign: 'center',
    marginBottom: 8,
    lineHeight: 17,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    width: '100%',
    marginBottom: 6,
  },
  indexBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#eff6ff',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
    flexShrink: 0,
  },
  indexBadgeText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#2563eb',
  },
  inputWrapper: {
    flex: 1,
    minWidth: 0,
  },
  input: {
    width: '100%',
    minWidth: 0,
    borderWidth: 1,
    borderColor: '#d1d5db',
    backgroundColor: '#ffffff',
    color: '#111827',
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 9,
    fontSize: 15,
  },
  removeBtn: {
    marginLeft: 6,
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#fee2e2',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  removeBtnText: {
    color: '#dc2626',
    fontSize: 13,
    fontWeight: '700',
  },
  addRowBtn: {
    alignSelf: 'center',
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#93c5fd',
    backgroundColor: '#eff6ff',
    marginTop: 2,
    marginBottom: 8,
  },
  addRowBtnText: {
    color: '#1d4ed8',
    fontSize: 13,
    fontWeight: '600',
  },
  submitBtn: {
    backgroundColor: '#22c55e',
    paddingVertical: 11,
    paddingHorizontal: 18,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitBtnDisabled: {
    backgroundColor: '#9ca3af',
  },
  submitBtnText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
});
