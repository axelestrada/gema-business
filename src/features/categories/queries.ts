import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { commands, type Change, type Filter } from '@/bindings'
import { result } from '@/lib/ipc'

export function useCategories(scope: string, filter: Filter) {
	return useQuery({
		queryKey: ['categories', scope, filter],
		queryFn: () => result(commands.categories(scope, filter)),
	})
}
export function useCategoryMutation(scope: string) {
	const client = useQueryClient()
	return useMutation({
		mutationFn: (change: Change) => result(commands.mutate(scope, change)),
		onSuccess: () =>
			client.invalidateQueries({ queryKey: ['categories', scope] }),
	})
}
