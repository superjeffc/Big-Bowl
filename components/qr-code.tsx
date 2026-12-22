import * as QRCodeCore from 'qrcode/lib/core/qrcode';
import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';

interface QRCodeProps {
  value: string;
  size?: number;
  darkColor?: string;
  lightColor?: string;
}

interface RunSegment {
  startCol: number;
  length: number;
}

export function QRCodeMatrix({
  value,
  size = 190,
  darkColor = '#111827',
  lightColor = '#ffffff',
}: QRCodeProps) {
  const { matrixSize, rowRuns, cellSize, boardSize } = useMemo(() => {
    const qr = QRCodeCore.create(value, { errorCorrectionLevel: 'M' });
    const count = qr.modules.size;
    // Snap cell size to integer pixels so adjacent rows never show subpixel seams
    const snappedCell = Math.max(3, Math.floor(size / count));
    const exactBoard = snappedCell * count;

    const runsByRow: RunSegment[][] = [];
    for (let r = 0; r < count; r++) {
      const runs: RunSegment[] = [];
      let c = 0;
      while (c < count) {
        if (qr.modules.get(r, c)) {
          const startCol = c;
          while (c < count && qr.modules.get(r, c)) {
            c++;
          }
          runs.push({ startCol, length: c - startCol });
        } else {
          c++;
        }
      }
      runsByRow.push(runs);
    }

    return {
      matrixSize: count,
      rowRuns: runsByRow,
      cellSize: snappedCell,
      boardSize: exactBoard,
    };
  }, [value, size]);

  const quietZone = Math.max(12, cellSize * 2);

  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={`QR code for ${value}`}
      style={[
        styles.wrapper,
        {
          backgroundColor: lightColor,
          padding: quietZone,
        },
      ]}
    >
      <View
        style={{
          width: boardSize,
          height: boardSize,
          backgroundColor: lightColor,
          position: 'relative',
        }}
      >
        {matrixSize > 0 &&
          rowRuns.map((runs, rowIndex) =>
            runs.map((run) => (
              <View
                key={`${rowIndex}-${run.startCol}`}
                style={{
                  position: 'absolute',
                  top: rowIndex * cellSize,
                  left: run.startCol * cellSize,
                  width: run.length * cellSize,
                  height: cellSize,
                  backgroundColor: darkColor,
                }}
              />
            ))
          )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#e5e7eb',
    alignSelf: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.06,
    shadowRadius: 6,
    elevation: 2,
  },
});
