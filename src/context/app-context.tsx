
'use client';

import React, { createContext, useContext, useState, useMemo, type ReactNode, useCallback, useEffect, useRef } from 'react';
import type { Transaction, Budget, Goal, Achievement, Profile, AppData } from '@/types';
import { startOfToday } from 'date-fns';
import { useToast } from '@/hooks/use-toast';
import { Trophy } from 'lucide-react';
import { useAuth } from './auth-context';
import { db } from '@/lib/firebase';
import { doc, getDoc, setDoc, onSnapshot } from 'firebase/firestore';
import { sanitizeObject } from '@/lib/utils';
import { catchUp, expandRecurring, fundGoals, spendingByCategory, totals } from '@/lib/money';

// Default data for a new user
const defaultProfile: Profile = {
    firstName: 'New',
    lastName: 'User',
    college: 'Your College',
    degree: 'Your Major',
    graduationYear: new Date().getFullYear() + 4,
};

const defaultGoals: Goal[] = [
  {
    id: 'g1',
    name: 'Save for a new laptop',
    targetAmount: 500,
    currentAmount: 0,
    allocation: 100,
  },
];

const defaultAchievements: Achievement[] = [
    { id: 'budget-master-food', name: 'Budget Master: Food', description: 'Keep your food spending under budget for a month.', achieved: false },
    { id: 'budget-master-entertainment', name: 'Budget Master: Entertainment', description: 'Keep your entertainment spending under budget for a month.', achieved: false },
    { id: 'budget-master-transportation', name: 'Budget Master: Transportation', description: 'Keep your transportation spending under budget for a month.', achieved: false },
    { id: 'budget-master-utilities', name: 'Budget Master: Utilities', description: 'Keep your utility spending under budget for a month.', achieved: false },
    { id: 'budget-master-rent', name: 'Budget Master: Rent', description: 'Keep your rent spending under budget for a month.', achieved: false },
    { id: 'on-a-roll-3', name: 'On a Roll!', description: 'Log in for 3 days in a row.', achieved: false },
    { id: 'weekly-warrior-7', name: 'Weekly Warrior', description: 'Log in for 7 days in a row.', achieved: false },
    { id: 'transaction-tracker-10', name: 'Transaction Tracker', description: 'Log at least 10 transactions.', achieved: false },
];


export const defaultData: AppData = sanitizeObject({
    transactions: [],
    budgets: [],
    goals: defaultGoals,
    achievements: defaultAchievements,
    profile: defaultProfile,
    lastLoginDate: new Date().toISOString().split('T')[0],
    dailyStreak: 1,
});


interface AppContextType {
  transactions: Transaction[];
  addTransaction: (transaction: Transaction) => void;
  updateTransaction: (transaction: Transaction) => void;
  deleteTransaction: (id: string) => void;
  addMultipleTransactions: (newTransactions: Transaction[]) => void;
  budgets: Budget[];
  addBudget: (budget: Budget) => void;
  updateBudget: (budget: Budget) => void;
  goals: Goal[];
  addGoal: (goal: Omit<Goal, 'id' | 'currentAmount'>) => void;
  updateGoal: (goal: Goal) => void;
  updateMultipleGoals: (goals: Goal[]) => void;
  deleteGoal: (id: string) => void;
  totalSavings: number;
  dailyStreak: number;
  setDailyStreak: (streak: number) => void;
  lastLoginDate: string;
  setLastLoginDate: (date: string) => void;
  achievements: Achievement[];
  unlockAchievement: (id: string) => void;
  profile: Profile;
  updateProfile: (profile: Profile) => void;
  isDataLoading: boolean;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export function AppProvider({ children }: { children: ReactNode }) {
  const { user, loading: isAuthLoading } = useAuth();
  const [appData, setAppData] = useState<AppData>(defaultData as AppData);
  const [isDataLoading, setIsDataLoading] = useState(true);
  const { toast } = useToast();
  const isInitialMount = useRef(true);

  // Effect to load and listen for user data from Firestore
  useEffect(() => {
    // Only run if auth is resolved and we have a user
    if (isAuthLoading || !user) {
      if (!isAuthLoading) {
        setIsDataLoading(false); // No user, so data loading is "finished"
        setAppData(defaultData as AppData);
      }
      return;
    }

    setIsDataLoading(true);
    isInitialMount.current = true; // Reset initial mount flag on user change
    const userDocRef = doc(db, 'users', user.uid);
    
    const unsubscribe = onSnapshot(userDocRef, (docSnap) => {
      if (docSnap.exists()) {
        const data = docSnap.data() as AppData;
        setAppData(data);
      } else {
        // Fallback if doc doesn't exist, though it should be created on register
        setDoc(userDocRef, defaultData);
        setAppData(defaultData as AppData);
      }
      setIsDataLoading(false);
    }, (error) => {
        console.error("Firestore snapshot error:", error);
        toast({ title: 'Connection Error', description: 'Could not connect to the database.', variant: 'destructive'});
        setIsDataLoading(false);
    });

    return () => unsubscribe();
  }, [user, isAuthLoading, toast]);

  const updateFirestore = useCallback(async (data: Partial<AppData>) => {
    if (!user) return; // Don't update if there's no user.
    const userDocRef = doc(db, 'users', user.uid);
    try {
        // Sanitize the data before sending it to Firestore
        await setDoc(userDocRef, sanitizeObject(data), { merge: true });
    } catch (error) {
        console.error("Error updating document: ", error);
        toast({ title: 'Sync Error', description: 'Failed to save your changes.', variant: 'destructive'});
    }
  }, [user, toast]);


  const transactions = appData.transactions || [];
  const budgets = appData.budgets || [];
  const goalDetails = Array.isArray(appData.goals) ? appData.goals : defaultGoals;
  const dailyStreak = appData.dailyStreak || 1;
  const lastLoginDate = appData.lastLoginDate || new Date().toISOString().split('T')[0];
  const achievements = appData.achievements || defaultAchievements;
  const profile = appData.profile || defaultProfile;

  const totalSavings = useMemo(() => totals(transactions).savings, [transactions]);

  const goals = useMemo(() => fundGoals(goalDetails, totalSavings), [goalDetails, totalSavings]);

  // A recurring entry becomes its payments so far, plus the template that schedules the next one
  const withPayments = (transaction: Transaction): Transaction[] => {
    const { template, payments } = expandRecurring(transaction, startOfToday(), new Date(transaction.date));
    return [...payments, template].map(t => sanitizeObject(t) as Transaction);
  };

  const addTransaction = (transaction: Transaction) => {
    const added = transaction.isRecurring ? withPayments(transaction) : [{ ...transaction, recurrencePeriod: null, nextDueDate: null }];
    updateFirestore({ transactions: [...added, ...transactions] });
  };

  const addMultipleTransactions = (newTransactions: Transaction[]) => {
    const updatedTransactions = [...newTransactions, ...transactions];
    updateFirestore({ transactions: updatedTransactions });
  };

  const updateTransaction = (updatedTransaction: Transaction) => {
    const becameRecurring = updatedTransaction.isRecurring && !transactions.find(t => t.id === updatedTransaction.id)?.isRecurring;
    const replacement = becameRecurring ? withPayments(updatedTransaction) : [sanitizeObject(updatedTransaction) as Transaction];
    const newTransactions = transactions.flatMap(t => t.id === updatedTransaction.id ? replacement : [t]);
    updateFirestore({ transactions: newTransactions });
  };
  
  const deleteTransaction = (id: string) => {
    const newTransactions = transactions.filter(t => t.id !== id);
    updateFirestore({ transactions: newTransactions });
  };

  const addBudget = (budget: Budget) => {
    const newBudgets = [...budgets, budget];
    updateFirestore({ budgets: newBudgets });
  };

  const updateBudget = (updatedBudget: Budget) => {
    const newBudgets = budgets.map(b => b.id === updatedBudget.id ? updatedBudget : b)
    updateFirestore({ budgets: newBudgets });
  };
  
  const addGoal = (goal: Omit<Goal, 'id' | 'currentAmount'>) => {
    const newGoal: Goal = { ...goal, id: crypto.randomUUID(), currentAmount: 0 };
    const newGoals = [...goalDetails, newGoal];
    updateFirestore({ goals: sanitizeObject(newGoals.map(g => ({ ...g, currentAmount: undefined }))) });
  };
  
  const updateGoal = (updatedGoal: Goal) => {
    const newGoals = goalDetails.map(g => g.id === updatedGoal.id ? { ...g, ...updatedGoal } : g);
    updateFirestore({ goals: sanitizeObject(newGoals.map(g => ({ ...g, currentAmount: undefined }))) });
  };

  const updateMultipleGoals = (updatedGoals: Goal[]) => {
    updateFirestore({ goals: sanitizeObject(updatedGoals.map(g => ({ ...g, currentAmount: undefined }))) });
  };

  const deleteGoal = (id: string) => {
    const newGoals = goalDetails.filter(g => g.id !== id);
    updateFirestore({ goals: sanitizeObject(newGoals.map(g => ({ ...g, currentAmount: undefined }))) });
  }

  const setDailyStreak = (streak: number) => {
      updateFirestore({ dailyStreak: streak });
  };
  
  const setLastLoginDate = (date: string) => {
      updateFirestore({ lastLoginDate: date });
  };

  const updateProfile = (newProfile: Profile) => {
    updateFirestore({ profile: newProfile });
  };

  const unlockAchievement = useCallback((id: string) => {
    let achievementUnlocked = false;
    let achievementName = '';

    const currentAchievements = appData.achievements || defaultAchievements;

    const newAchievements = currentAchievements.map(ach => {
        if (ach.id === id && !ach.achieved) {
            achievementUnlocked = true;
            achievementName = ach.name;
            return { ...ach, achieved: true };
        }
        return ach;
    });

    if (achievementUnlocked) {
        updateFirestore({ achievements: newAchievements });
        setTimeout(() => {
            toast({
                title: (
                    <div className="flex items-center gap-2">
                        <Trophy className="h-5 w-5 text-amber-400" />
                        <span className="font-semibold">Achievement Unlocked!</span>
                    </div>
                ),
                description: `You've earned the "${achievementName}" medal.`,
            });
        }, 500);
    }
  }, [appData.achievements, updateFirestore, toast]);
  
  // Effect to process recurring transactions
  useEffect(() => {
    if (isDataLoading || isInitialMount.current) {
        if(!isDataLoading) {
          isInitialMount.current = false;
        }
        return;
    }

    const updated = catchUp(transactions, startOfToday());
    if (updated) updateFirestore({ transactions: updated.map(t => sanitizeObject(t) as Transaction) });
  }, [isDataLoading, transactions, updateFirestore]);

  // Effect to check for budget achievements
  useEffect(() => {
    if (isDataLoading || isInitialMount.current) {
      return;
    }

    const spending = spendingByCategory(transactions);

    budgets.forEach(budget => {
      const achievementId = `budget-master-${budget.category.toLowerCase().replace(' ', '-')}`;
      const spent = spending[budget.category] || 0;
      if (spent > 0 && spent <= budget.target) {
        unlockAchievement(achievementId);
      }
    });
  }, [budgets, transactions, unlockAchievement, isDataLoading]);

  const value = useMemo(() => ({
    transactions,
    addTransaction,
    updateTransaction,
    deleteTransaction,
    addMultipleTransactions,
    budgets,
    addBudget,
    updateBudget,
    goals,
    addGoal,
    updateGoal,
    updateMultipleGoals,
    deleteGoal,
    totalSavings,
    dailyStreak,
    setDailyStreak,
    lastLoginDate,
    setLastLoginDate,
    achievements,
    unlockAchievement,
    profile,
    updateProfile,
    isDataLoading,
  }), [transactions, budgets, goals, totalSavings, dailyStreak, lastLoginDate, achievements, profile, isDataLoading, unlockAchievement, updateProfile, addTransaction, updateTransaction, deleteTransaction, addMultipleTransactions, addBudget, updateBudget, addGoal, updateGoal, updateMultipleGoals, deleteGoal, setDailyStreak, setLastLoginDate]);

  return (
    <AppContext.Provider value={value}>
      {children}
    </AppContext.Provider>
  );
}

export function useAppContext(): AppContextType {
  const context = useContext(AppContext);
  if (context === undefined) {
    throw new Error('useAppContext must be used within an AppProvider');
  }
  return context;
}
