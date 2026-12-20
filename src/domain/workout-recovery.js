export async function applyWorkoutRecoveryOperation({ db, auth, storage, uid, operation, matchesSnapshot, calculateMetrics, serverTimestamp, onError = () => {} }) {
  const ref = db.collection('workouts').doc(operation.firestoreId);
  try {
    const outcome = await db.runTransaction(async (transaction) => {
      if (auth.currentUser?.uid !== uid) throw Object.assign(new Error('The signed-in account changed.'), { beforeWrite: true });
      const current = await transaction.get(ref);
      if (auth.currentUser?.uid !== uid) throw Object.assign(new Error('The signed-in account changed.'), { beforeWrite: true });
      if (!current.exists) return operation.operationKind === 'delete' ? 'confirmed' : 'conflict';
      const data = current.data();
      if (data.userId !== uid) return 'conflict';
      if (operation.operationKind === 'delete') {
        if (!matchesSnapshot(data, operation.intent.expected)) return 'conflict';
        transaction.delete(ref);
        return 'confirmed';
      }
      const { expected, desired } = operation.intent;
      if (matchesSnapshot(data, desired)) return 'confirmed';
      if (!matchesSnapshot(data, expected)) return 'conflict';
      const metrics = calculateMetrics({ weight: desired.weight, repetitions: desired.repetitions, rpe: desired.rpe });
      transaction.update(ref, { weight: desired.weight, repetitions: desired.repetitions, rpe: desired.rpe, e1RM: metrics.e1RM, intensityVolume: metrics.intensityVolume, updatedAt: serverTimestamp() });
      return 'confirmed';
    });
    if (auth.currentUser?.uid !== uid) return 'account-changed';
    if (outcome === 'conflict') {
      operation.status = 'conflict';
      await storage.putOperation(operation);
      return outcome;
    }
    await storage.deleteOperation(uid, operation.firestoreId);
    return outcome;
  } catch (error) {
    if (auth.currentUser?.uid !== uid) return 'account-changed';
    operation.status = error?.code === 'permission-denied' || error?.code === 'invalid-argument' ? 'error' : 'pending';
    await storage.putOperation(operation);
    onError(error);
    throw error;
  }
}
